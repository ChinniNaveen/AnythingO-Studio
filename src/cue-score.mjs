// Score to picture (Naveen 16 Nov 2026, item 3 of the music and voice proposal): music written from a cue sheet in exact
// seconds, the method behind his best instrumental verdicts (the 12-Short week, "music match the scene"; First Rain v2).
// From KB ai-music/examples/scoring-shorts-to-picture.md: every on-screen event with its second; each cue a whole number
// of beats at its own tempo, so the next cue starts exactly on its second instead of drifting; one job per cue; the
// length is the video's, fullest in the last 4 s, ending on a held chord; under a voice only held notes.

const LOW = 40;
const HIGH = 200;
const round3 = (n) => Math.round(n * 1000) / 1000;

/** "1:02.5" or "62.5" -> seconds, or NaN. */
export function readTime(text) {
  const m = /^(?:(\d+):)?(\d+(?:\.\d+)?)$/.exec(String(text).trim());
  return m ? Number(m[1] || 0) * 60 + Number(m[2]) : NaN;
}
/** seconds -> "1:02.5" */
export const showTime = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

/**
 * A cue sheet in the person's words, one event a line: "0:06.5 the turn", "22 reveal - music drops to one note".
 * Returns [{ t, what }] in time order, starting at 0. Throws a plain sentence for a line it can't read.
 */
export function parseCueSheet(text) {
  const events = [];
  for (const [i, raw] of String(text || '').split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^(\d+(?::\d+)?(?:\.\d+)?)\s*(?:s\b)?\s*[-–:]?\s*(.*)$/.exec(line);
    const t = m ? readTime(m[1]) : NaN;
    if (!Number.isFinite(t)) throw new Error(`Line ${i + 1} of the cue sheet needs a time first, such as "0:06.5 the turn".`);
    events.push({ t: round3(t), what: (m[2] || '').trim().slice(0, 160) || 'change' });
  }
  if (!events.length) throw new Error('Write the cue sheet: one event a line, each with its time, such as "0:06.5 the turn".');
  events.sort((a, b) => a.t - b.t);
  const out = [];
  for (const e of events) { const last = out[out.length - 1]; if (last && e.t - last.t < 0.5) { last.what = `${last.what}; ${e.what}`; continue; } out.push(e); }
  if (out[0].t > 0) out.unshift({ t: 0, what: 'start' });
  return out;
}

/** Beats for a stretch of `seconds` near `bpm`, so the tempo that fills it exactly stays within 40 to 200 BPM. */
function beatsFor(seconds, bpm) {
  let beats = Math.max(1, Math.round((seconds * bpm) / 60));
  while ((beats * 60) / seconds > HIGH && beats > 1) beats -= 1;
  while ((beats * 60) / seconds < LOW) beats += 1;
  return beats;
}

/**
 * The clock for a cue sheet: each cue a whole number of beats at its own tempo, the whole piece a whole number of 4/4
 * bars, so every cue starts exactly on its second. length is the video's. Returns { cues, bars, beats, tempo } with
 * tempo as music-skill's step map [[beat, bpm], ...].
 */
export function cuePlan(events, { length, bpm = 80 }) {
  const end = Number(length);
  if (!(end > 0)) throw new Error('Give the length of the video in seconds.');
  const kept = events.filter((e) => e.t < end - 0.5);
  if (kept.length < events.length && events.some((e) => e.t > end)) throw new Error(`A cue is after the end of the video (${showTime(end)}). Make the length longer or move the cue.`);
  const cues = kept.map((e, i) => ({ ...e, from: e.t, to: i + 1 < kept.length ? kept[i + 1].t : end }));
  let at = 0;
  for (const cue of cues) { cue.seconds = round3(cue.to - cue.from); cue.beats = beatsFor(cue.seconds, bpm); }
  // Whole bars: add (or take away) the few beats that complete the last bar, one at a time, each to the cue whose tempo
  // moves least for it, so no single cue jumps in speed. Of adding and taking away, the one that strays least wins.
  const total = cues.reduce((t, c) => t + c.beats, 0);
  const pad = (4 - (total % 4)) % 4;
  const tempoOf = (c, beats) => (beats * 60) / c.seconds;
  const spread = (count, step) => {
    const beats = cues.map((c) => c.beats);
    for (let k = 0; k < count; k += 1) {
      let best = -1; let cost = Infinity;
      cues.forEach((c, i) => { const next = beats[i] + step; const t = tempoOf(c, next); if (next >= 1 && t >= LOW && t <= HIGH && Math.abs(t - bpm) < cost) { cost = Math.abs(t - bpm); best = i; } });
      if (best < 0) return null;
      beats[best] += step;
    }
    return { beats, worst: Math.max(...cues.map((c, i) => Math.abs(tempoOf(c, beats[i]) - bpm))) };
  };
  const options = pad ? [spread(pad, 1), spread(4 - pad, -1)].filter(Boolean).sort((a, b) => a.worst - b.worst) : [];
  if (options.length) options[0].beats.forEach((b, i) => { cues[i].beats = b; });
  for (const cue of cues) { cue.startBeat = at; cue.bpm = round3((cue.beats * 60) / cue.seconds); at += cue.beats; }
  const beats = at;
  return { cues, beats, bars: Math.ceil(beats / 4), tempo: cues.map((c) => [c.startBeat, c.bpm]), length: end };
}

/** What the writer is told: the exact clock, each cue with its job, and the rules that made the scores match the scene. */
export function cueSheetText(plan, { underVoice = false } = {}) {
  const lines = [
    'This piece is scored to picture. Every change must land on its cue\'s first beat, so use exactly this clock:',
    `"clock": {"bars": ${plan.bars}, "meter": [4, 4], "tempo": ${JSON.stringify(plan.tempo)}, "tail_seconds": 4} (a step map: each cue is a whole number of beats at its own tempo, so it ends on the next cue's second).`,
    'The cues (one job each: what changes there):',
    ...plan.cues.map((c, i) => `${i + 1}. ${showTime(c.from)}-${showTime(c.to)}, beats ${c.startBeat}-${c.startBeat + c.beats} at ${c.bpm} BPM: ${c.what}`),
    'Scoring rules:',
    '- One short motif carried across the cues and changed in character (instrument, register, rhythm), not new tunes per cue.',
    '- Start quiet; rise at the turn; warmest or biggest at the payoff. A single on-screen hit gets a note to the half beat.',
    `- The fullest part in the last 4 seconds (from ${showTime(Math.max(0, plan.length - 4))}), ending on a held chord. No sudden hits, and no drums in calm cues.`,
    '- Make "sections" follow the cues where they fall on bar lines; a cue inside a bar still changes on its beat.',
  ];
  if (underVoice) lines.push('- A voice speaks over this music: under speech only held notes (pads, low strings), melody touches only in the pauses, and keep 300 Hz to 3 kHz light so the voice sits on top.');
  return lines.join('\n');
}
