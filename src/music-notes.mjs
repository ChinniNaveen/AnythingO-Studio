// Sound > Music "Write the notes (music-skill)" (issue #97, part 1 #98): pick a mood, describe the music, and a writer model
// writes every note into a song.json that music-skill (github.com/owoevan-dev/music-skill, MIT) plays on free recorded
// instruments on the CPU. Shared by the screen (src/MusicNotes.jsx) and the desktop side (electron/music-skill.mjs).
// The model only ever writes data (song.json); Studio never runs code a model wrote.
import { RAGAS, ragaLine } from './ragas.mjs';
import { cuePlan, cueSheetText, parseCueSheet } from './cue-score.mjs';
import { LONGEST, MUSIC_KEYS } from './music-options.mjs';
import { MODEL_PROFILES, priceText } from './model-profiles.mjs';

export const NOTES_CHOICE = 'music-skill:notes';
export const NOTES_LABEL = 'Write the notes (music-skill): editable MIDI + stems, no GPU';
export const isNotes = (choice) => String(choice || '').trim() === NOTES_CHOICE;
export const NOTES_SHORTEST = 15;
export const NOTES_DEFAULT_SECONDS = 60;

// The sound banks Studio installs (names from music-skill's soundbank-lock.json): orchestra strings, solo strings, harp,
// timpani, mallets and two pianos. Measured on 13 Nov 2026: about 1.3 GB downloaded, about 3 GB on disk after setup (2.97 GB measured on a GitHub Windows runner).
export const NOTES_BANKS = 'vsco,vsco_strings,vsco_extra,vcsl,piano_osiris';
export const NOTES_DOWNLOAD_BYTES = 1.3e9;
export const NOTES_DISK_BYTES = 3.0e9;

export const ARTICULATIONS = ['legato', 'detached', 'staccato'];
export const DYNAMICS = ['soft', 'medium', 'loud'];

// The first four rows follow the measured cues in music-skill references/moods.md (Eerola, Friberg and Bresin 2013):
// happy = major, fast, high, staccato; sad = minor, slow, slightly low, softer, legato, darker; peaceful = major, slow,
// high, soft, legato, darker; scary = minor, slightly faster, low, loud, brighter. moods.md measures no cues for the
// other moods, so those rows are Studio's own starting points (source: 'studio') and the writer is told so. Suspense /
// dread follows moods.md's "Unease" section: the frightening cues held soft and slow under it.
export const MOODS = [
  { id: 'sad', label: 'Sad', source: 'moods.md', key: 'D minor', bpm: 64, articulation: 'legato', dynamics: 'soft', register: 'slightly low', brightness: 'darker' },
  { id: 'happy', label: 'Happy', source: 'moods.md', key: 'G major', bpm: 124, articulation: 'staccato', dynamics: 'medium', register: 'high', brightness: 'any' },
  { id: 'peaceful', label: 'Peaceful', source: 'moods.md', key: 'F major', bpm: 66, articulation: 'legato', dynamics: 'soft', register: 'high', brightness: 'darker' },
  { id: 'tense', label: 'Tense / scary', source: 'moods.md', key: 'C minor', bpm: 100, articulation: 'detached', dynamics: 'loud', register: 'low', brightness: 'brighter' },
  { id: 'hopeful', label: 'Hopeful / rising', source: 'studio', key: 'D major', bpm: 84, articulation: 'legato', dynamics: 'medium', register: 'rising from middle to high', brightness: 'brighter at the end' },
  { id: 'nostalgic', label: 'Nostalgic', source: 'studio', key: 'C major', bpm: 72, articulation: 'legato', dynamics: 'soft', register: 'middle', brightness: 'warm' },
  { id: 'epic', label: 'Epic / triumphant', source: 'studio', key: 'E flat major', bpm: 108, articulation: 'detached', dynamics: 'loud', register: 'wide, low to high', brightness: 'brighter' },
  { id: 'romantic', label: 'Romantic', source: 'studio', key: 'B flat major', bpm: 70, articulation: 'legato', dynamics: 'medium', register: 'middle', brightness: 'warm' },
  { id: 'mysterious', label: 'Mysterious', source: 'studio', key: 'E minor', bpm: 76, articulation: 'legato', dynamics: 'soft', register: 'low to middle', brightness: 'darker' },
  { id: 'dread', label: 'Suspense / dread', source: 'moods.md', key: 'B minor', bpm: 60, articulation: 'legato', dynamics: 'soft', register: 'low', brightness: 'darker' },
  { id: 'action', label: 'Action / chase', source: 'studio', key: 'D minor', bpm: 150, articulation: 'staccato', dynamics: 'loud', register: 'wide, low to high', brightness: 'brighter' },
  { id: 'heroic', label: 'Heroic', source: 'studio', key: 'C major', bpm: 112, articulation: 'detached', dynamics: 'loud', register: 'middle to high', brightness: 'brighter' },
  { id: 'angry', label: 'Angry / aggressive', source: 'studio', key: 'C sharp minor', bpm: 140, articulation: 'staccato', dynamics: 'loud', register: 'low', brightness: 'brighter' },
  { id: 'lonely', label: 'Lonely / melancholic', source: 'studio', key: 'A minor', bpm: 58, articulation: 'legato', dynamics: 'soft', register: 'middle', brightness: 'darker' },
  { id: 'dreamy', label: 'Dreamy', source: 'studio', key: 'E flat major', bpm: 68, articulation: 'legato', dynamics: 'soft', register: 'high', brightness: 'warm' },
  { id: 'calm', label: 'Calm / meditative', source: 'studio', key: 'D major', bpm: 56, articulation: 'legato', dynamics: 'soft', register: 'middle', brightness: 'darker' },
  { id: 'devotional', label: 'Devotional', source: 'studio', key: 'D major', bpm: 72, articulation: 'legato', dynamics: 'medium', register: 'middle', brightness: 'warm' },
  { id: 'inspirational', label: 'Inspirational', source: 'studio', key: 'G major', bpm: 96, articulation: 'legato', dynamics: 'medium', register: 'rising from middle to high', brightness: 'brighter at the end' },
  { id: 'playful', label: 'Playful', source: 'studio', key: 'F major', bpm: 116, articulation: 'staccato', dynamics: 'medium', register: 'high', brightness: 'brighter' },
  { id: 'comedy', label: 'Comedy / quirky', source: 'studio', key: 'B flat major', bpm: 128, articulation: 'staccato', dynamics: 'medium', register: 'wide jumps', brightness: 'brighter' },
  { id: 'festive', label: 'Festive / celebration', source: 'studio', key: 'A major', bpm: 132, articulation: 'detached', dynamics: 'loud', register: 'high', brightness: 'brighter' },
  { id: 'lullaby', label: 'Lullaby', source: 'studio', key: 'F major', bpm: 60, articulation: 'legato', dynamics: 'soft', register: 'middle', brightness: 'warm' },
  { id: 'other', label: 'Other…', source: 'studio', key: 'C major', bpm: 90, articulation: 'legato', dynamics: 'medium', register: 'middle', brightness: 'any' },
];

/** The settings a mood starts with, as a fresh copy the screen may change. */
export function moodSettings(id) {
  const mood = MOODS.find((m) => m.id === id);
  if (!mood) throw new Error('Choose a mood.');
  const { key, bpm, articulation, dynamics, register, brightness } = mood;
  return { key, bpm, articulation, dynamics, register, brightness };
}

/** "D minor, 64 BPM, legato, soft" */
export const settingsLine = (s = {}) => `${s.key}, ${s.bpm} BPM, ${s.articulation}, ${s.dynamics}`;

/** What the person asked for, checked. Only a mood and a description are needed. Throws a plain sentence. */
export function notesBrief(input = {}) {
  const mood = MOODS.find((m) => m.id === input.mood);
  if (!mood) throw new Error('Choose a mood.');
  const moodWords = String(input.moodWords || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (mood.id === 'other' && !moodWords) throw new Error('Write the mood in your own words.');
  const describe = String(input.describe || '').replace(/\s+/g, ' ').trim().slice(0, 600);
  if (!describe) throw new Error('Describe the music.');
  const seconds = input.seconds === undefined || input.seconds === '' ? NOTES_DEFAULT_SECONDS : Math.round(Number(input.seconds));
  if (!(seconds >= NOTES_SHORTEST && seconds <= LONGEST)) throw new Error(`The length must be ${NOTES_SHORTEST} to ${LONGEST} seconds.`);
  const settings = { ...moodSettings(mood.id), ...(input.settings || {}) };
  if (!MUSIC_KEYS.includes(settings.key)) throw new Error('Choose a key from the list.');
  settings.bpm = Math.round(Number(settings.bpm));
  if (!(settings.bpm >= 40 && settings.bpm <= 200)) throw new Error('The tempo must be 40 to 200 BPM.');
  if (!ARTICULATIONS.includes(settings.articulation)) throw new Error('Choose legato, detached or staccato.');
  if (!DYNAMICS.includes(settings.dynamics)) throw new Error('Choose soft, medium or loud.');
  return {
    mood: mood.id, moodLabel: mood.id === 'other' ? moodWords : mood.label, moodWords, moodSource: mood.source, describe, seconds, settings,
    instruments: String(input.instruments || '').replace(/\s+/g, ' ').trim().slice(0, 200),
    style: STYLES.some((st) => st.id === input.style) ? input.style : 'auto',
    name: String(input.name || '').trim().slice(0, 80),
    // Release B (16 Nov 2026): a raga picked from the feeling, and joined-up notes with one shared hall by default.
    raga: RAGAS[input.raga] ? input.raga : '',
    blend: input.blend !== false,
    // The mix pass (item 4): stage seating, clean lows, air, mono lows, phone bass, -14 LUFS, on the final render.
    mix: input.mix !== false,
    // Score to picture (item 3): a cue sheet in exact seconds; the length is then the video's.
    ...(String(input.cues || '').trim() ? { cues: cuePlan(parseCueSheet(input.cues), { length: seconds, bpm: settings.bpm }).cues.map(({ t, what }) => ({ t, what })), underVoice: !!input.underVoice } : {}),
  };
}

const SONG_LIMIT = 8 * 1024 * 1024;
/** What is wrong with a song.json before it is saved or handed to music-skill. An empty list means validate may check it. */
export function songProblems(song) {
  if (!song || typeof song !== 'object' || Array.isArray(song)) return ['The song is not a JSON object.'];
  const problems = [];
  if (song.schema !== 'music-production/v1') problems.push('The song\'s "schema" must be "music-production/v1".');
  if (!Array.isArray(song.tracks) || !song.tracks.length) problems.push('The song has no parts ("tracks").');
  let size = 0;
  try { size = JSON.stringify(song).length; } catch { problems.push('The song cannot be saved as JSON.'); }
  if (size > SONG_LIMIT) problems.push('The song is larger than 8 MB.');
  return problems;
}

/** A folder name from the song's name: letters, digits, spaces and dashes. */
export const pieceStem = (name) => String(name || '').replace(/[^\w -]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40).replace(/ /g, '-') || 'notes';

// ---- Part 2 (#99): the writer model composes the song in up to 3 rounds. ----
// Runs on the screen side: ask(messages) is any writer model (cloud or Ollama, through Plugins), and check(song, round)
// is the desktop side saving the song and running music-skill's `validate` and `round`. The model's reply is only ever
// parsed as JSON; nothing in it is run.
export const NOTES_ROUNDS = 3;
const BEATS = 4;

/** Bars that give about `seconds` at this tempo in 4/4. */
export const barsFor = (seconds, bpm) => Math.max(2, Math.round((Number(seconds) * Number(bpm)) / 60 / BEATS));

/** Which of music-skill's style guides fits the description (sent with SKILL.md, schema.md and moods.md). */
// The style guides music-skill ships (references/*.md). Auto picks one from the description's words.
export const STYLES = [
  { id: 'auto', label: 'Fit the description' },
  { id: 'film', label: 'Film score', file: 'film-score.md', words: /\b(film|movie|cinematic|orchestra|orchestral|trailer|score)\b/i },
  { id: 'piano', label: 'Piano and chamber', file: 'piano-and-chamber.md', words: /\b(piano|chamber|quartet|trio|duet|solo)\b/i },
  { id: 'pop', label: 'Pop and ballad', file: 'pop-and-ballad.md', words: /\b(pop|ballad|song|chorus|verse)\b/i },
  { id: 'anime', label: 'Anime opening', file: 'anime-opening.md', words: /\b(anime|j-?pop|opening theme)\b/i },
  { id: 'game', label: 'Game music', file: 'game-music.md', words: /\b(game|rpg|level|boss|chiptune|8-?bit)\b/i },
  { id: 'scene', label: 'Scene music (under dialogue)', file: 'scene-music.md', words: /\b(visual novel|under dialogue|background for a scene|cutscene)\b/i },
  { id: 'jazz', label: 'Jazz and funk', file: 'jazz-and-funk.md', words: /\b(jazz|funk|swing|bossa|blues)\b/i },
  { id: 'rock', label: 'Rock and metal', file: 'rock-and-metal.md', words: /\b(rock|metal|punk|riff|distorted guitar)\b/i },
  { id: 'electronic', label: 'Electronic', file: 'electronic.md', words: /\b(edm|electronic|synth|techno|house|trance|dubstep|synthwave)\b/i },
  { id: 'beats', label: 'Lo-fi and beats', file: 'beats.md', words: /\b(lo-?fi|hip ?hop|beats|trap|boom ?bap)\b/i },
  { id: 'baroque', label: 'Baroque', file: 'baroque.md', words: /\b(baroque|bach|vivaldi|harpsichord|fugue)\b/i },
];
/** Which of music-skill's style guides fits: the chosen style, or the first whose words the description uses. */
export const styleGuideFor = (describe, style = 'auto') => (STYLES.find((s) => s.id === style && s.file)
  || STYLES.slice(1).find((s) => s.words.test(String(describe))) || STYLES[1]).file;

// Naveen on First Rain: "the notes are cut cut", "it should be blended, which makes music more beautiful". The settings
// that fixed it there (First Rain v2): legato on every melody, notes held a little into the next, one shared hall.
export const BLEND_RULES = [
  '  - Blended, never choppy: every melody and counter line is joined. On recorded strings and winds use "performance.legato" {"mode": "crossfade", "crossfade_ms": 140, "gap_ms": 60, "max_interval": 12, "portamento_ms": 60}; on a single-sample lead (bansuri, flute, voice) use "performance.legato" {"max_interval": 7, "glide_ms": 70, "gap_ms": 80, "max_notes": 6}.',
  '  - Hold melody notes a little into the next one: "gate" about 1.1 on each melody note in "performance.notes" (1.15 on the last note of a phrase).',
  '  - One shared hall for the whole piece: "mix": {"c80_db": 6} (dry mixes measured +18 to +23 dB and sounded cut off), and no part fully dry.',
];

/** The messages for the first round. refs: { skill, schema, moods, style, styleName, banks } (texts from the skill). */
export function notesMessages(brief, refs = {}) {
  const s = brief.settings;
  const bars = barsFor(brief.seconds, s.bpm);
  const plan = brief.cues?.length ? cuePlan(brief.cues, { length: brief.seconds, bpm: s.bpm }) : null;
  const system = [
    'You are a composer. You write every note of one original instrumental piece as a single music-skill project file',
    '(song.json, "schema": "music-production/v1"). You cannot run code, scripts or commands, and nobody will run any for you:',
    'reply with ONLY the JSON object (optionally inside one ```json block). No Python, no explanation.',
    'Rules:',
    '- Every part ("tracks") uses "engine": "soundfont", "soundfont" set to one of the installed banks below, and that bank\'s "program" and "bank" numbers.',
    '- Every note has an "id" unique in its part (lower-case letters, digits, underscores), "on" (beat from 0), "duration" (beats) and "pitch" (MIDI number). Give each note a velocity in "performance.notes".',
    plan ? `- Length: exactly ${brief.seconds} seconds, ${plan.bars} bars of 4/4 on the cue sheet's tempo map (given below).` : `- Length: ${brief.seconds} seconds. In 4/4 at ${s.bpm} BPM that is about ${bars} bars ("clock": {"bars": ${bars}, "meter": [4, 4], "tempo": [[0, ${s.bpm}]], "tail_seconds": 4}).`,
    '- "sections" cover every bar with no gaps. Every "performance.cc" beat lies inside the song (0 to bars x 4). One part never strikes the same key twice at the same moment.',
    '- Put your musical reasons in "decisions" (a list of short sentences).',
    '- Quality: Studio plays the final version at 48 kHz / 24-bit with player-like timing added afterwards, so write on the grid and aim for a finished, release-ready piece:',
    '  - "mix": {"chain": "bus", "rules": 2, "target_lufs": -14}, with "dynamics": "wide" for orchestral, chamber, piano and organ music.',
    '  - A full arrangement of 4 to 8 parts, each with its "role": a melody, an answering or counter line, inner harmony, a bass line, and drums or percussion where the style has them. Give each part its own register so they do not mask each other.',
    '  - A real form: sections that build (intro, statement, development or bridge, climax about two thirds in, ending), the climax denser and higher, and a proper ending (final cadence and a held last chord).',
    '  - Sustained strings, winds and brass: "performance.dynamics" curves (phrase swells, crescendos into the climax) on banks with dynamic layers (vsco, vsco_extra, vsco_strings, cello_bigcat), "performance.legato" {"mode": "crossfade"} on slurred lines, "performance.offset_ms" about -90 on slow-speaking sustained strings.',
    '  - Velocities follow the phrase (growing to its peak, softer at its end), with breaths between phrases; spread the parts across the stereo field with "mix.pan" and seat back-row parts with "mix.depth_m".',
    ...(brief.blend ? BLEND_RULES : []),
    '',
    'Installed sound banks and their presets (bank:program, name, range):',
    refs.banks || '(not given)',
    '',
    ...(refs.skill ? ['=== music-skill SKILL.md (how the skill composes; ignore its setup and command steps, Studio does those) ===', refs.skill, ''] : []),
    ...(refs.schema ? ['=== references/schema.md (the project file) ===', refs.schema, ''] : []),
    ...(refs.moods ? ['=== references/moods.md (which cues carry each mood) ===', refs.moods, ''] : []),
    ...(refs.style ? [`=== references/${refs.styleName} ===`, refs.style, ''] : []),
  ].join('\n');
  const user = [
    `Mood: ${brief.moodLabel}${brief.moodSource === 'moods.md' ? ' (follow its measured cues in moods.md)' : ''}.`,
    `Musical settings: ${settingsLine(s)}; melody register ${s.register}; timbre ${s.brightness}.`,
    `The music: ${brief.describe}`,
    brief.instruments ? `Instruments: ${brief.instruments}.` : 'Instruments: choose from the installed banks to fit the description.',
    brief.raga ? `Raga: ${ragaLine(brief.raga, s.key)} The melody and the hook use only these notes and move the way the raga moves (up by the ascent, down by the descent); open with a short free, alap-like phrase, and land the peak on beat 1 with a tihai (one short phrase three times). Where the key and the raga differ, the raga's notes win.` : '',
    brief.style && brief.style !== 'auto' ? `Style: ${STYLES.find((st) => st.id === brief.style)?.label} (follow the style guide below).` : '',
    plan ? cueSheetText(plan, { underVoice: brief.underVoice }) : '',
    `Length: ${brief.seconds} seconds.`,
    'Reply with the whole song.json.',
  ].filter(Boolean).join('\n');
  return [{ role: 'system', content: system }, { role: 'user', content: user }];
}

/** The writer's reply -> { song } or { problem }. Takes a ```json block, or the outermost { … }. Never runs anything. */
export function songFromReply(text) {
  const reply = String(text ?? '');
  const fenced = /```(?:json)?[^\n]*\n([\s\S]*?)```/i.exec(reply)?.[1];
  const start = reply.indexOf('{'); const end = reply.lastIndexOf('}');
  const candidates = [fenced, start >= 0 && end > start ? reply.slice(start, end + 1) : ''].filter(Boolean);
  if (!candidates.length) return { problem: 'The reply had no JSON object. Reply with only the song.json object.' };
  let lastError = '';
  for (const body of candidates) {
    try { const song = JSON.parse(body); const problems = songProblems(song); return problems.length ? { problem: problems.join(' ') } : { song }; }
    catch (error) { lastError = String(error.message || error); }
  }
  return { problem: `The reply is not valid JSON (${lastError.slice(0, 160)}). Reply with only the song.json object, complete.` };
}

/** What the model is told after a round. */
export function feedbackText(result, round, rounds = NOTES_ROUNDS) {
  if (!result.valid) return `Round ${round} of ${rounds}: music-skill refused the song:\n${result.errors}\nFix every point and send the whole song.json again.`;
  const questions = result.questions || [];
  return [`Round ${round} of ${rounds}: music-skill validated and rendered a draft (${result.status || 'draft'}).`,
    questions.length ? `Its score review asks ${questions.length} question${questions.length === 1 ? '' : 's'}. Answer each with a musical decision (a fix, or keep it and say why in "decisions"):\n${questions.map((q) => `- ${q}`).join('\n')}` : 'Its score review asks no questions.',
    result.summary ? `Measurements of the draft:\n${result.summary}` : '',
    'Send the whole revised song.json.'].filter(Boolean).join('\n\n');
}

/**
 * The rounds. ask(messages) -> reply text; check(song, round) -> { valid, errors, status, questions, summary }.
 * Stops on success (valid, no review questions), after `rounds`, or when a round makes no progress (the same refusal
 * again, or no fewer review questions). Returns { song, round, stop, history } with the best valid song; throws, with
 * the last messages, when no round gave a valid song.
 */
export async function writeNotes({ brief, refs, ask, check, rounds = NOTES_ROUNDS, onRound = () => {}, onProgress = () => {}, stopped = () => false }) {
  const messages = notesMessages(brief, refs);
  const history = [];
  let best = null; let lastError = ''; let stop = 'rounds';
  for (let round = 1; round <= rounds; round += 1) {
    if (stopped()) throw new Error('Stopped.');
    onProgress(`Round ${round} of ${rounds}: the writer is composing…`);
    const reply = await ask(messages);
    const parsed = songFromReply(reply);
    let result;
    if (parsed.problem) result = { valid: false, errors: parsed.problem, questions: [] };
    else { onProgress(`Round ${round} of ${rounds}: music-skill is checking and playing a draft…`); result = await check(parsed.song, round); }
    const entry = { round, valid: !!result.valid, questions: (result.questions || []).length, status: result.status || '', errors: result.valid ? '' : String(result.errors || '') };
    history.push(entry);
    onRound([...history]);
    if (result.valid) {
      const previous = best;
      if (!best || entry.questions <= best.questions) best = { song: parsed.song, round, questions: entry.questions };
      if (!entry.questions) { stop = 'success'; break; }
      if (previous && entry.questions >= previous.questions) { stop = 'no progress'; break; }
    } else if (round > 1 && entry.errors && entry.errors === lastError) { stop = 'no progress'; break; }
    lastError = entry.errors;
    if (round === rounds) break;
    messages.push({ role: 'assistant', content: String(reply) }, { role: 'user', content: feedbackText(result, round, rounds) });
  }
  if (!best) {
    const last = history.at(-1);
    throw new Error(`The writer did not make a valid song in ${history.length} round${history.length === 1 ? '' : 's'}${stop === 'no progress' ? ' (the same problem came back)' : ''}. Last problem: ${last?.errors || 'unknown'}`);
  }
  return { song: best.song, round: best.round, stop, history };
}

/** About how many tokens the rounds use, and the words for the cost before Make. */
export const notesTokens = (seconds, refsChars = 90000) => ({ input: Math.round(refsChars / 4) + 600, output: 4000 + Math.round(Number(seconds) * 220) });

/** Words for the cost of up to 3 rounds, from the model's price when Studio knows it. writer: "company:model". */
export function notesCostText(writer, seconds) {
  const [provider, ...rest] = String(writer || '').split(':'); const model = rest.join(':');
  if (!provider || !model || /^YOUR_/.test(model)) return 'Choose who writes the notes to see the cost.';
  if (provider === 'ollama') return 'Free: the writer runs on this PC. Small models often fail; Studio stops after 3 rounds.';
  if (provider === 'chatgpt') return 'Uses your ChatGPT plan.';
  const { input, output } = notesTokens(seconds);
  const profile = MODEL_PROFILES.find((p) => p.id === model);
  const match = /\$([\d.]+) in, \$([\d.]+) out, per million tokens/.exec(profile?.price?.text || '');
  // Each round sends the whole conversation again: the references, and every earlier song and review.
  const one = match ? (input * Number(match[1]) + output * Number(match[2])) / 1e6 : 0;
  const three = match ? ((3 * input + 3 * output) * Number(match[1]) + 3 * output * Number(match[2])) / 1e6 : 0;
  return match ? `About $${one.toFixed(2)} for one round, up to $${three.toFixed(2)} for ${NOTES_ROUNDS} rounds (${model}, ${priceText(profile)}).`
    : `About ${Math.round((input + output) / 1000)}k tokens a round, up to ${NOTES_ROUNDS} rounds; price not known for ${model}.`;
}

// ---- Part 3 (#100): the piece in Your music, and notes for FL Studio. ----

/** Length of a song in seconds from its clock (bars x beats per bar at the first tempo, plus the tail). */
export function songSeconds(song) {
  const clock = song?.clock || {};
  const bpm = Number(clock.tempo?.[0]?.[1]) || 0;
  const beats = Number(clock.meter?.[0]) || 4;
  if (!bpm || !Number(clock.bars)) return 0;
  return Math.round((Number(clock.bars) * beats * 60 / bpm + (Number(clock.tail_seconds) || 0)) * 10) / 10;
}

/** The text of FOR-FL-STUDIO.txt: tempo, key, mood, the parts, and how to bring the MIDI and stems into FL Studio. */
export function flStudioNotes({ song, brief = null, parts = [] }) {
  const clock = song?.clock || {};
  const bpm = brief?.settings?.bpm || Number(clock.tempo?.[0]?.[1]) || '';
  const meter = Array.isArray(clock.meter) ? clock.meter.join('/') : '4/4';
  const key = brief?.settings?.key || 'not written in the song (see harmony in song.json)';
  const list = parts.length ? parts.map((p) => `  - ${p}: midi/${p}.mid and stems/${p}.wav`).join('\n') : '  (none)';
  return [
    `${String(song?.title || 'Untitled')} (made with AnythingO Studio and music-skill)`,
    '',
    `Tempo: ${bpm} BPM, ${meter}`,
    `Key: ${key}`,
    `Mood: ${brief?.moodLabel || 'not given'}`,
    ...(brief?.settings ? [`Settings: ${settingsLine(brief.settings)}`] : []),
    ...(brief?.describe ? [`Described as: ${brief.describe}`] : []),
    `Length: about ${songSeconds(song)} s (${clock.bars || '?'} bars)`,
    ...(brief?.writer ? [`Written by: ${brief.writer}`] : []),
    '',
    'Parts:',
    list,
    '',
    'In your DAW (such as Logic, Ableton, Reaper, or FL Studio):',
    `1. Set the project tempo to ${bpm} BPM before you drag anything in, so the bars line up.`,
    '2. Stems (the sound as made): drag the files in stems/ into your timeline or Playlist and drop each on its own track at bar 1. They all start at the same moment, so they stay in time.',
    '3. MIDI (to change notes or instruments): drag a file from midi/ onto an instrument track (or Channel rack / Playlist track at bar 1), then assign any virtual instrument plugin. composition.mid holds every part in one file.',
    '4. preview.mp3 and master.wav are the full mix, to compare with your version.',
    '',
    'song.json holds every note; rounds/ (when there) keeps each round the writer made.',
    '',
  ].join('\r\n');
}

/** The line in flows-sound-library.json for a finished piece, so it shows in Your music. */
export function notesLibraryItem(made, song, brief = null) {
  return {
    id: `notes-${Date.now()}`, kind: 'music', source: 'music-skill',
    name: String(song?.title || brief?.describe || 'Notes').slice(0, 60),
    model: brief?.writer || 'music-skill', file: made.preview, folder: made.folder, seconds: songSeconds(song), at: new Date().toISOString(),
    ...(brief ? { mood: brief.moodLabel, prompt: brief.describe, bpm: brief.settings?.bpm, key: brief.settings?.key } : { bpm: Number(song?.clock?.tempo?.[0]?.[1]) || undefined }),
    parts: made.parts,
  };
}
