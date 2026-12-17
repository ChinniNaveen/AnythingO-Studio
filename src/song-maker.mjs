// Sound > Music > Song (the Like the Rain recipe, Naveen 16 Nov 2026): a full sung song from ACE-Step 1.5 Turbo, made
// the way his liked songs were made outside Studio. Story and feeling come first, the lyric is checked against the
// lyric-craft rules before anything is sung, two takes are made (seeds 98 and 41: his pick 3 times in 4), and each take
// is finished: the intro trimmed by whole bars so the voice starts at about 3 s, mastered to -14 LUFS with peaks near
// -1 dB, and saved as 48 kHz / 24-bit WAV and FLAC for FL Studio with stems, MIDI sketches and the tempo and key.
// This file holds only the rules and numbers, so the screen and electron/song-maker.mjs agree and it can be tested.
import { MUSIC_KEYS } from './music-options.mjs';
import { RAGAS } from './ragas.mjs';

export const SONG_SEEDS = [98, 41];
export const SONG_SHORTEST = 60;
export const SONG_LONGEST = 240;
export const SONG_LENGTH = 180;
export const SONG_LANGUAGES = [
  { id: 'en', label: 'English' },
  { id: 'te', label: 'Telugu' },
  { id: 'hi', label: 'Hindi' },
  { id: 'ta', label: 'Tamil' },
];
export const DEFAULT_SONG_STYLE = 'modern Indian pop, light syncopated drums, warm round bass, clean electric guitar, soft synth pad, intimate close vocal, catchy hook';
// Naveen's picks had the voice in front 55 to 75% of the time: about 6 to 9 points less than the take with the most.
export const VOICE_SHARE_RANGE = [0.55, 0.75];
// The lyric-craft cliché ban (D:\AI-Knowledge\ai-music\lyric-craft.md): fine only when turned fresh.
export const CLICHES = ['wash away the pain', 'heart of gold', 'tears like rain', 'forever and ever', 'light up my world', 'broken heart', 'you complete me', 'end of time'];

const clean = (text, max) => String(text || '').replace(/\s+/g, ' ').trim().slice(0, max);
const fail = (text) => { throw new Error(text); };

/** What the person asked for, checked. Throws a plain sentence. */
export function songRequest(input = {}) {
  const title = clean(input.title, 60) || fail('Give the song a title (2 to 4 words that hold the feeling).');
  const lyrics = String(input.lyrics || '').replace(/\r/g, '').trim().slice(0, 4000);
  if (lyrics.split(/\s+/).filter(Boolean).length < 20) fail('Write the lyric first: a verse and a chorus at least, with [verse] and [chorus] tags.');
  if (!/\[\s*(verse|chorus)/i.test(lyrics)) fail('Mark the parts of the lyric with tags such as [verse], [chorus] and [bridge], so the singer knows where each part goes.');
  const seconds = Math.round(Number(input.seconds) || SONG_LENGTH);
  if (seconds < SONG_SHORTEST || seconds > SONG_LONGEST) fail(`A song can be ${SONG_SHORTEST} to ${SONG_LONGEST} seconds long.`);
  const bpm = Math.min(200, Math.max(40, Math.round(Number(input.bpm) || 98)));
  const key = MUSIC_KEYS.includes(input.key) ? input.key : 'D minor';
  const language = SONG_LANGUAGES.some((l) => l.id === input.language) ? input.language : 'en';
  const asked = Array.isArray(input.seeds) ? input.seeds : SONG_SEEDS;
  const seeds = [...new Set(asked.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n < 2147483647))].slice(0, 4);
  if (!seeds.length) fail('Give at least one take number (seed), such as 98.');
  return { title, story: clean(input.story, 600), emotion: clean(input.emotion, 120), peak: clean(input.peak, 60),
    style: clean(input.style, 500) || DEFAULT_SONG_STYLE, lyrics, language, bpm, key, seconds, seeds, raga: RAGAS[input.raga] ? input.raga : '' };
}

/** The words ACE-Step reads as tags: the style, then the feeling, so the feeling steers the whole take. */
export const songTags = (song) => [song.style, song.emotion, song.raga ? `${RAGAS[song.raga].name} raga colour` : ''].filter(Boolean).join(', ').slice(0, 600);

/** The lyric split into its tagged parts: [{ tag: 'chorus', lines: [...] }]. Lines before any tag go in an untagged part. */
export function lyricParts(lyrics) {
  const parts = [];
  for (const raw of String(lyrics || '').split('\n')) {
    const line = raw.trim();
    const tag = /^\[\s*([^\]]+?)\s*\]$/.exec(line);
    if (tag) { parts.push({ tag: tag[1].toLowerCase().replace(/\s*\d+$/, '').replace(/[\s_]+/g, '-'), lines: [] }); continue; }
    if (!line) continue;
    if (!parts.length) parts.push({ tag: '', lines: [] });
    parts[parts.length - 1].lines.push(line);
  }
  return parts;
}

/**
 * The lyric-craft checks a program can make. Each is { id, ok, text, ask? }: ask means a person must look (it never
 * blocks). The craft a program can't judge (images, the turn, prosody) stays with the writer and Naveen's ear.
 */
export function lyricChecks(lyrics, { title = '', language = 'en' } = {}) {
  const parts = lyricParts(lyrics);
  const has = (re) => parts.some((p) => re.test(p.tag));
  const choruses = parts.filter((p) => /^chorus$/.test(p.tag));
  const all = parts.flatMap((p) => p.lines);
  const lower = all.join('\n').toLowerCase();
  const titleWords = clean(title, 60).toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').trim();
  const firstChorus = choruses[0]?.lines || [];
  const titleInChorus = !!titleWords && firstChorus.length > 0 && [firstChorus[0], firstChorus[firstChorus.length - 1]].some((l) => l.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').includes(titleWords));
  const found = CLICHES.filter((c) => lower.includes(c));
  const long = all.filter((l) => l.split(/\s+/).length > 12);
  const english = language === 'en';
  const checks = [
    { id: 'parts', ok: has(/^verse/) && choruses.length > 0, text: 'Has verses and a chorus, each marked with a tag' },
    { id: 'chorus-returns', ok: choruses.length >= 2, text: 'The chorus comes back at least twice' },
    { id: 'title', ok: titleInChorus, text: titleWords ? `The title "${clean(title, 60)}" is the first or last line of the chorus` : 'Give a title, and put it in the first or last line of the chorus' },
    { id: 'post-chorus', ok: has(/^post-?chorus/) || (!!titleWords && lower.split(titleWords).length - 1 >= 3), text: 'A post-chorus hook repeats the title after the chorus' },
    { id: 'bridge', ok: has(/^bridge/), text: 'A bridge that turns: a new angle, a confession or a reveal' },
    { id: 'cliches', ok: found.length === 0, text: found.length ? `Cut or turn fresh: ${found.map((c) => `"${c}"`).join(', ')}` : 'No banned clichés' },
    { id: 'short-lines', ok: long.length === 0, text: long.length ? `${long.length} line${long.length === 1 ? ' is' : 's are'} longer than 12 words: shorter lines sing better` : 'Lines are short enough to sing' },
  ];
  if (english) checks.push({ id: 'you', ok: /\b(you|your|you're)\b/i.test(lower), text: 'At least one part is sung to "you": songs people cry to speak to someone' });
  else checks.push({ id: 'own-words', ok: false, ask: true, text: `${SONG_LANGUAGES.find((l) => l.id === language)?.label || 'This language'} words must be written or checked by you; ACE-Step's accent in Indian languages is weak, so listen closely` });
  return { checks, passed: checks.filter((c) => !c.ask).every((c) => c.ok) };
}

/** Loudness per window (dB) of mono samples. */
export function levels(samples, rate, window = 0.5) {
  const n = Math.max(1, Math.round(window * rate));
  const out = [];
  for (let i = 0; i + n <= samples.length; i += n) {
    let sum = 0;
    for (let j = i; j < i + n; j += 1) sum += samples[j] * samples[j];
    out.push(20 * Math.log10(Math.sqrt(sum / n) + 1e-9));
  }
  return out;
}

/**
 * Where the voice starts, where the music ends and how much of the time the voice is in front, from the loudness of the
 * mix and of the separated vocal (same window). The same rules as finish_song.py, which made the Like the Rain master.
 */
export function voiceMeasure(mix, vocal, window = 0.5) {
  const n = Math.min(mix.length, vocal.length);
  let start = -1;
  for (let i = 0; i < n && start < 0; i += 1) if (vocal[i] > -28 && vocal.slice(i, i + 4).every((v) => v > -35)) start = i * window;
  let last = -1;
  for (let i = 0; i < n; i += 1) if (mix[i] > -40) last = i;
  let music = 0; let front = 0;
  for (let i = 0; i < n; i += 1) if (mix[i] > -40) { music += 1; if (vocal[i] > mix[i] - 12) front += 1; }
  return { voiceAt: start, musicEnd: last < 0 ? n * window : (last + 1) * window, share: music ? Math.round((front / music) * 100) / 100 : 0 };
}

/** The trim: cut the intro by whole bars so the voice lands 2.5 s to one bar after that (about 3 s), and end just after the music. */
export function trimPlan({ voiceAt = -1, musicEnd, length, bpm }) {
  const bar = (4 * 60) / bpm;
  const start = voiceAt > 0 ? Math.max(0, Math.floor((voiceAt - 2.5) / bar) * bar) : 0;
  const end = Math.min((Number(musicEnd) || length) + 0.5, length);
  return { start: Math.round(start * 1000) / 1000, end: Math.round(end * 1000) / 1000, seconds: Math.round((end - start) * 1000) / 1000, bar: Math.round(bar * 1000) / 1000,
    voiceAt: voiceAt > 0 ? Math.round((voiceAt - start) * 10) / 10 : -1 };
}

/** The master chain without the loudness step: the trim, a clean-up EQ, gentle glue, a short fade in, 4 s fade out. */
export function masterChain(plan) {
  const fadeOut = Math.max(0, plan.seconds - 4).toFixed(2);
  return [`atrim=${plan.start.toFixed(3)}:${plan.end.toFixed(3)}`, 'asetpts=PTS-STARTPTS', 'highpass=f=28:poles=2', 'equalizer=f=280:t=q:w=1.0:g=-1.5',
    'equalizer=f=3000:t=q:w=1.0:g=1.2', 'highshelf=f=11000:g=1.5', 'acompressor=threshold=-18dB:ratio=1.8:attack=25:release=220:makeup=1',
    'afade=t=in:d=0.3', `afade=t=out:st=${fadeOut}:d=4`].join(',');
}

/** First pass: measure how loud the finished song would be. */
export const measureArgs = (raw, chain) => ['-hide_banner', '-nostats', '-i', raw, '-af', `${chain},loudnorm=I=-14:TP=-1.0:LRA=10:print_format=json`, '-f', 'null', '-'];

/** The numbers loudnorm printed, or a plain error. */
export function parseLoudnorm(stderr) {
  const found = String(stderr || '').match(/\{[^{}]*"input_i"[^{}]*\}/gs);
  if (!found) throw new Error('The song\'s loudness could not be measured.');
  return JSON.parse(found[found.length - 1]);
}

/** Second pass: the master, levelled to -14 LUFS with a limiter, as 48 kHz / 24-bit WAV with no copied tags. */
export function masterArgs(raw, chain, m, wav) {
  const loud = `loudnorm=I=-14:TP=-1.2:LRA=10:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`;
  return ['-loglevel', 'error', '-y', '-i', raw, '-map_metadata', '-1', '-af', `${chain},${loud},alimiter=limit=0.87:attack=3:release=80:level=false`, '-ar', '48000', '-c:a', 'pcm_s24le', wav];
}

export const flacArgs = (wav, flac) => ['-loglevel', 'error', '-y', '-i', wav, '-c:a', 'flac', '-sample_fmt', 's32', flac];
export const mp3Args = (wav, mp3) => ['-loglevel', 'error', '-y', '-i', wav, '-c:a', 'libmp3lame', '-b:a', '320k', mp3];
export const meterArgs = (file) => ['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-'];
/** A stem lined up with the master: the same trim and fades, 48 kHz / 24-bit, not mastered. */
export const stemArgs = (stem, plan, wav) => ['-loglevel', 'error', '-y', '-i', stem, '-af',
  `atrim=${plan.start.toFixed(3)}:${plan.end.toFixed(3)},asetpts=PTS-STARTPTS,afade=t=in:d=0.3,afade=t=out:st=${Math.max(0, plan.seconds - 4).toFixed(2)}:d=4`, '-ar', '48000', '-c:a', 'pcm_s24le', wav];

/** Integrated loudness and true peak from ebur128's summary. */
export function parseMeter(stderr) {
  const text = String(stderr || '');
  const lufs = [...text.matchAll(/I:\s+(-?[\d.]+) LUFS/g)].pop();
  const peak = [...text.matchAll(/Peak:\s+(-?[\d.]+) dBFS/g)].pop();
  return { lufs: lufs ? Number(lufs[1]) : null, peak: peak ? Number(peak[1]) : null };
}

/** How a take's voice share sits against Naveen's picks. */
export function shareWords(share) {
  if (!(share > 0)) return '';
  const pct = Math.round(share * 100);
  const [lo, hi] = VOICE_SHARE_RANGE;
  return `voice in front ${pct}%${share < lo ? ' (less than your picks)' : share > hi ? ' (more than your picks)' : ' (in the range of your picks)'}`;
}

/** File-name piece for the tempo and key, so FL Studio's project can be set from the name: 98bpm_D-minor. */
export const tempoKeyTag = (bpm, key) => `${Math.round(bpm)}bpm_${String(key).replace(/\s+/g, '-')}`;

/** Demucs's six stems and the ones worth a MIDI sketch (drums never; vocals as the melody). */
export const STEMS = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other'];
export const MIDI_STEMS = ['vocals', 'bass', 'guitar', 'piano', 'other'];

/** The note beside every finished take: what is in the folder and how to open it in FL Studio 2026. */
export function flReadme({ title, take, seed, bpm, key, seconds, master, flac, stems = [], midi = [], voiceAt = -1, share = 0, lufs = null, peak = null }) {
  const lines = [
    `${title}, take ${take} (seed ${seed})`,
    `Tempo ${Math.round(bpm)} BPM · key ${key} (asked of the model; check by ear) · 4/4 · ${Math.round(seconds)} s`,
    `Master: ${master} (48 kHz, 24-bit${lufs !== null ? `, ${lufs} LUFS` : ''}${peak !== null ? `, peaks ${peak} dBFS` : ''})${flac ? ` and ${flac}` : ''}`,
    voiceAt > 0 ? `The voice starts at ${voiceAt} s; the intro was trimmed by whole bars, so bar 1 starts at 0:00.` : 'The intro was not trimmed (the voice could not be found).',
    share > 0 ? `${shareWords(share)[0].toUpperCase()}${shareWords(share).slice(1)}.` : '',
    '',
    'In your DAW (such as Logic, Ableton, Reaper, or FL Studio):',
    `1. Set the project tempo to ${Math.round(bpm)} BPM.`,
    '2. Drag the master or the stems onto separate tracks at bar 1. Every file starts at the same moment, so they line up.',
    stems.length ? `3. Stems (48 kHz WAV, lined up with the master, not mastered): ${stems.join(', ')}.` : '3. No stems: the stems tool (Demucs) was not found on this PC.',
    midi.length ? `4. MIDI sketches (basic-pitch; a sketch to play over, not exact notes): ${midi.join(', ')}. Drag one onto a channel to hear it on your own instrument.` : '4. No MIDI: the stems tool (basic-pitch) was not found on this PC.',
    '',
    'Made with ACE-Step 1.5 Turbo (MIT licence: commercial use allowed). Stems by Demucs (MIT), MIDI by basic-pitch (Apache-2.0).',
    'When you upload a song with this AI voice, answer Yes to "altered or synthetic content".',
  ];
  return `${lines.filter((l, i) => l !== '' || lines[i - 1] !== '').join('\r\n')}\r\n`;
}

export const VERDICTS = [
  { id: 'love', label: 'Love it' },
  { id: 'good', label: 'Good' },
  { id: 'no', label: 'Not this one' },
];
