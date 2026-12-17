// Narration with a saved narrator (issue #181, part 1 of #180). The method Naveen approved by ear on 14 Nov 2026:
// Maya 2 speaks each sentence cloned from the narrator's calm (or tense) clip, Chatterbox VC turns every sentence back
// into the calm clip so the voice never drifts, and the sentences are joined with set pauses and an even loudness.
// Telugu for a narrator who is not a Telugu voice goes through a Telugu-trained reader of the same gender first
// ("route A"): direct Telugu from an English voice sounds foreign. Pure functions only, shared by the window and the
// desktop side (electron/narrate.mjs).
import { cleanVoiceTags } from './voice-fit.mjs';

/** Seconds of silence between sentences. */
export const PAUSES = { calm: 0.55, tense: 0.45, change: 0.7, paragraph: 0.9 };
/** Maya 2's built-in Telugu voices that read Telugu for route A. */
export const TELUGU_READERS = { m: 'Sreekar', f: 'Charvi' };
export const NARRATION_LANGS = [{ value: 'en', label: 'English' }, { value: 'te', label: 'Telugu' }];
export const MOST_SENTENCES = 400;
export const LONGEST_SENTENCE = 300;
const AUDIO = /\.(wav|mp3|flac|m4a|ogg|opus|aac)$/i;
const tidy = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();

/** Cuts a sentence that is too long for one go at word boundaries. */
const pieces = (sentence) => {
  if (sentence.length <= LONGEST_SENTENCE) return [sentence];
  const out = [];
  let line = '';
  for (const word of sentence.split(' ')) {
    if (line && `${line} ${word}`.length > LONGEST_SENTENCE) { out.push(line); line = word; } else line = line ? `${line} ${word}` : word;
  }
  if (line) out.push(line);
  return out;
};

/**
 * The script as sentences: [{ text, mood: 'calm' | 'tense', last }], last = the sentence ends its paragraph.
 * A blank line starts a new paragraph; a paragraph that starts with [tense] is read with the tense clip.
 */
export function splitScript(script) {
  const lines = [];
  for (const raw of String(script ?? '').replace(/\r/g, '').split(/\n\s*\n/)) {
    let para = tidy(raw);
    let mood = 'calm';
    if (/^\[tense\]/i.test(para)) { mood = 'tense'; para = tidy(para.slice(7)); }
    if (!para) continue;
    const sentences = para.split(/(?<=[.!?।॥])\s+/).map(tidy).filter(Boolean).flatMap(pieces);
    sentences.forEach((text, i) => lines.push({ text, mood, last: i === sentences.length - 1 }));
  }
  if (!lines.length) throw new Error('Type or paste the script to narrate.');
  if (lines.length > MOST_SENTENCES) throw new Error(`The script is too long: ${lines.length} sentences. Narrate it in parts of up to ${MOST_SENTENCES}.`);
  return lines;
}

/** Seconds of silence after sentence i (0 after the last one). */
export function pauseAfter(lines, i) {
  if (i >= lines.length - 1) return 0;
  const line = lines[i];
  if (line.last) return PAUSES.paragraph;
  if (lines[i + 1].mood !== line.mood) return PAUSES.change;
  return line.mood === 'tense' ? PAUSES.tense : PAUSES.calm;
}

/** Who reads the words, and whether the result is turned back into the narrator's calm voice. */
export function narrationRoute(narrator, lang) {
  if (!['en', 'te'].includes(lang)) throw new Error('Choose English or Telugu.');
  if (lang === 'te' && !narrator.telugu) return { reader: 'builtin', builtin: TELUGU_READERS[narrator.gender === 'f' ? 'f' : 'm'], convert: true };
  return { reader: 'narrator', builtin: '', convert: true };
}

/** A narrator as typed in, checked. Throws a plain sentence. */
export function checkNarrator(input = {}) {
  const name = tidy(input.name).slice(0, 40);
  if (!name) throw new Error('Give the narrator a name.');
  if (!['m', 'f'].includes(input.gender)) throw new Error('Say whether the narrator is a man or a woman (for Telugu).');
  const calm = String(input.calm || '').trim();
  if (!calm) throw new Error('Choose the calm clip: 5 to 10 seconds of the voice speaking calmly.');
  const calmText = tidy(input.calmText).slice(0, 600);
  if (!calmText) throw new Error('Type the exact words of the calm clip.');
  const tense = String(input.tense || '').trim();
  const tenseText = tense ? tidy(input.tenseText).slice(0, 600) : '';
  if (tense && !tenseText) throw new Error('Type the exact words of the tense clip, or leave the tense clip out.');
  for (const file of [calm, tense].filter(Boolean)) if (!AUDIO.test(file)) throw new Error('Choose a sound file (WAV, MP3, FLAC, M4A or OGG).');
  return { name, gender: input.gender, calm, calmText, tense, tenseText, telugu: !!input.telugu, ...cleanVoiceTags(input) };
}

const join = (dir, file) => `${dir}${dir.includes('\\') ? '\\' : '/'}${file}`;

/**
 * What the Maya 2 script is given: the voices to clone (none for route A) and every sentence with its voice and the
 * file to write. Telugu readers are Maya's built-in voices, used by name.
 */
export function mayaJob({ model, narrator, lang, lines, outDir }) {
  const route = narrationRoute(narrator, lang);
  const clipLang = narrator.telugu ? 'te' : 'en';
  const voices = route.reader === 'builtin' ? [] : [
    { id: 'calm', ref: narrator.calm, text: narrator.calmText, lang: clipLang },
    ...(narrator.tense ? [{ id: 'tense', ref: narrator.tense, text: narrator.tenseText, lang: clipLang }] : []),
  ];
  const voiceFor = (mood) => (route.reader === 'builtin' ? route.builtin : mood === 'tense' && narrator.tense ? 'tense' : 'calm');
  return { model, voices, seed: 1234, lines: lines.map((line, i) => ({ text: line.text, lang, voice: voiceFor(line.mood), out: join(outDir, `said-${String(i + 1).padStart(3, '0')}.wav`) })) };
}

const quote = (file) => `'${String(file).replace(/'/g, "'\\''")}'`;
/** ffmpeg concat list: each sentence, then its silence file. gapFiles maps seconds -> a silence WAV. */
export function concatList(files, gaps, gapFiles) {
  return files.map((file, i) => [`file ${quote(file)}`, ...(gaps[i] ? [`file ${quote(gapFiles[gaps[i]])}`] : [])].join('\n')).join('\n') + '\n';
}

/** One silence WAV in the same format as the sentences (24 kHz mono, 16-bit). */
export const silenceArgs = (seconds, file) => ['-y', '-hide_banner', '-f', 'lavfi', '-i', 'anullsrc=r=24000:cl=mono', '-t', String(seconds), '-c:a', 'pcm_s16le', file];

/** Joins the list into one MP3 at -16 LUFS. */
export const finishArgs = (list, out) => ['-y', '-hide_banner', '-f', 'concat', '-safe', '0', '-i', list,
  '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11', '-ar', '24000', '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '160k', out];
