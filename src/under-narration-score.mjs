// Under-narration music score preset, cue alignment, pause-gap extractor, MIDI range guard,
// music-production/v1 composer, and music-skill report.json checker (Phase 3).
// Pure ESM, zero dependencies (safe in renderer/Vite, Electron main, and MCP server).
// Follows the proven narrated-Shorts scoring method (score24 / spec24):
// - Cue changes 0.275 s before each sentence (first at 0 s); total = last_end + 3.5 s; logo build = last_end + 0.1 s.
// - Under spoken lines only held pads/drones and low pulses below ~200 Hz.
// - Melodic touches land ONLY in pauses between spoken lines (from timings.json) and in the logo build.
// - Out-of-range instrument notes (e.g. vibes > MIDI 89) are auto-dropped by octaves instead of failing validation.

export const CUE_LEAD_SECONDS = 0.275;
export const OUTRO_HOLD_SECONDS = 3.5;
export const LOGO_BUILD_OFFSET_SECONDS = 0.1;
export const CLOCK_TAIL_SECONDS = 1.0;

export const PAUSE_PAD_BEFORE_SECONDS = 0.08;
export const PAUSE_PAD_AFTER_SECONDS = 0.12;
export const MIN_PAUSE_GAP_SECONDS = 0.45;
export const SPEAKING_PAD_BEFORE_SECONDS = 0.15;
export const SPEAKING_PAD_AFTER_SECONDS = 0.1;

export const PULSE_MODES = ['none', 'low', 'pizz', 'tick', 'heart'];
export const CUE_FLAGS = ['hush', 'swell', 'choir', 'airy', 'drone', 'bubbles', 'silent', 'horn'];
export const PAD_STYLES = ['strings', 'soft'];

export const NOTE_PITCH_CLASS = Object.freeze({
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4,
  F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11,
});

export const CHORD_QUALITIES = Object.freeze({
  '': [0, 4, 7],
  m: [0, 3, 7],
  maj7: [0, 4, 7, 11],
  m7: [0, 3, 7, 10],
  7: [0, 4, 7, 10],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  add9: [0, 4, 7, 14],
  madd9: [0, 3, 7, 14],
  5: [0, 7],
});

const STEP_SEMITONES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const PITCH_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

const round2 = (n) => Math.round(n * 100) / 100;
const round4 = (n) => Math.round(n * 10000) / 10000;

/** Parses a note name such as "C4", "F#6", "Bb3" or integer MIDI pitch into MIDI 0..127. */
export function parsePitch(value) {
  if (typeof value === 'number') {
    if (!Number.isInteger(value) || value < 0 || value > 127) {
      throw new Error(`Invalid MIDI pitch number: ${value}`);
    }
    return value;
  }
  const text = String(value ?? '').trim();
  const match = /^([A-G])([#b]*)(-?\d)$/.exec(text);
  if (!match) throw new Error(`Invalid pitch name: "${text}"`);
  const [, letter, accidentals, octaveStr] = match;
  let shift = 0;
  for (const ch of accidentals) shift += ch === '#' ? 1 : -1;
  const midi = 12 * (Number(octaveStr) + 1) + STEP_SEMITONES[letter] + shift;
  if (midi < 0 || midi > 127) throw new Error(`Pitch out of MIDI 0..127 range: "${text}" (${midi})`);
  return midi;
}

/** Formats a MIDI integer (e.g. 60 -> "C4", 89 -> "F6"). */
export function midiToNoteName(midi) {
  if (!Number.isInteger(midi) || midi < 0 || midi > 127) {
    throw new Error(`Invalid MIDI pitch: ${midi}`);
  }
  const octave = Math.floor(midi / 12) - 1;
  return `${PITCH_NAMES[midi % 12]}${octave}`;
}

/** Parses a chord symbol such as "Dm", "Bb", "Dadd9", "C#m7". */
export function parseChord(symbol) {
  const clean = String(symbol ?? '').trim();
  const match = /^([A-G][#b]?)(.*)$/.exec(clean);
  if (!match) throw new Error(`Invalid chord symbol: "${clean}"`);
  const [, rootName, quality] = match;
  if (!(rootName in NOTE_PITCH_CLASS)) throw new Error(`Unknown chord root: "${rootName}"`);
  if (!(quality in CHORD_QUALITIES)) {
    throw new Error(`Unsupported chord quality "${quality}" in "${clean}". Supported: ${Object.keys(CHORD_QUALITIES).map((q) => q || '(major)').join(', ')}.`);
  }
  return {
    symbol: clean,
    rootName,
    rootPc: NOTE_PITCH_CLASS[rootName],
    quality,
    intervals: [...CHORD_QUALITIES[quality]],
  };
}

/** Lowest MIDI pitch with pitch class `pc` (0..11) at or above `loMidi`. */
export function nearestPitchAtOrAbove(pc, loMidi) {
  const normPc = ((pc % 12) + 12) % 12;
  const delta = ((normPc - (loMidi % 12)) + 12) % 12;
  return loMidi + delta;
}

function makeInstrument(id, soundfont, patchBank, patchProgram, gmProgram, lowNote, highNote) {
  return Object.freeze({
    id,
    soundfont,
    patchBank,
    patchProgram,
    gmProgram,
    lowNote,
    highNote,
    lowMidi: parsePitch(lowNote),
    highMidi: parsePitch(highNote),
  });
}

/** Soundfont instruments matching music-skill / shortlib ranges (vibes ceiling F6 = MIDI 89). */
export const INSTRUMENTS = Object.freeze({
  piano: makeInstrument('piano', 'piano_osiris', 0, 0, 0, 'A0', 'C8'),
  harp: makeInstrument('harp', 'vcsl', 0, 46, 46, 'C1', 'G7'),
  celesta: makeInstrument('celesta', null, 0, 8, 8, 'C4', 'C8'),
  vibes: makeInstrument('vibes', 'vcsl', 0, 11, 11, 'F3', 'F6'),
  flute: makeInstrument('flute', 'vsco', 0, 73, 73, 'B3', 'D7'),
  guitar: makeInstrument('guitar', null, 0, 24, 24, 'E2', 'E6'),
  marimba: makeInstrument('marimba', null, 0, 12, 12, 'C3', 'C7'),
  musicbox: makeInstrument('musicbox', null, 0, 10, 10, 'C4', 'C8'),
  violins: makeInstrument('violins', 'vsco_strings', 0, 40, 48, 'G3', 'F#6'),
  violas: makeInstrument('violas', 'vsco_strings', 0, 41, 48, 'C3', 'F#6'),
  cellos: makeInstrument('cellos', 'vsco_strings', 0, 42, 48, 'C2', 'A5'),
  contrabass: makeInstrument('contrabass', 'vsco_extra', 0, 43, 43, 'E1', 'D4'),
  contrabass_pizz: makeInstrument('contrabass_pizz', 'vsco_extra', 3, 43, 43, 'E1', 'D4'),
  cellos_pizz: makeInstrument('cellos_pizz', 'vsco_strings', 2, 42, 45, 'C2', 'A5'),
  horn: makeInstrument('horn', 'vsco', 0, 60, 60, 'A1', 'G5'),
  choir: makeInstrument('choir', null, 0, 52, 52, 'C3', 'C6'),
});

/** Allowed pause-touch instruments with preferred play register and hard MIDI bounds. */
export const TOUCH_INSTRUMENTS = Object.freeze({
  celesta: Object.freeze({ id: 'celesta', label: 'Celesta', playLow: parsePitch('C6'), playHigh: parsePitch('C7'), minMidi: INSTRUMENTS.celesta.lowMidi, maxMidi: INSTRUMENTS.celesta.highMidi }),
  harp: Object.freeze({ id: 'harp', label: 'Harp', playLow: parsePitch('C5'), playHigh: parsePitch('C6'), minMidi: INSTRUMENTS.harp.lowMidi, maxMidi: INSTRUMENTS.harp.highMidi }),
  vibes: Object.freeze({ id: 'vibes', label: 'Vibraphone', playLow: parsePitch('C5'), playHigh: parsePitch('C6'), minMidi: INSTRUMENTS.vibes.lowMidi, maxMidi: INSTRUMENTS.vibes.highMidi }),
  piano: Object.freeze({ id: 'piano', label: 'Piano', playLow: parsePitch('C5'), playHigh: parsePitch('E6'), minMidi: INSTRUMENTS.piano.lowMidi, maxMidi: INSTRUMENTS.piano.highMidi }),
  marimba: Object.freeze({ id: 'marimba', label: 'Marimba', playLow: parsePitch('C5'), playHigh: parsePitch('C6'), minMidi: INSTRUMENTS.marimba.lowMidi, maxMidi: INSTRUMENTS.marimba.highMidi }),
  flute: Object.freeze({ id: 'flute', label: 'Flute', playLow: parsePitch('D5'), playHigh: parsePitch('D6'), minMidi: INSTRUMENTS.flute.lowMidi, maxMidi: INSTRUMENTS.flute.highMidi }),
  guitar: Object.freeze({ id: 'guitar', label: 'Nylon Guitar', playLow: parsePitch('E4'), playHigh: parsePitch('E5'), minMidi: INSTRUMENTS.guitar.lowMidi, maxMidi: INSTRUMENTS.guitar.highMidi }),
  musicbox: Object.freeze({ id: 'musicbox', label: 'Music Box', playLow: parsePitch('C5'), playHigh: parsePitch('C6'), minMidi: INSTRUMENTS.musicbox.lowMidi, maxMidi: INSTRUMENTS.musicbox.highMidi }),
});

export const TOUCH_INSTRUMENT_IDS = Object.freeze(Object.keys(TOUCH_INSTRUMENTS));

/**
 * Auto-shifts a MIDI pitch by octaves (-12 / +12) until it fits inside [lowMidi, highMidi].
 * Prevents validation failures like vibraphone notes above MIDI 89 (F6).
 */
export function clampPitchToRange(pitchOrName, lowMidi, highMidi) {
  const originalPitch = parsePitch(pitchOrName);
  const lo = Math.round(Number(lowMidi));
  const hi = Math.round(Number(highMidi));
  if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo > hi) {
    throw new Error(`Invalid MIDI range [${lowMidi}, ${highMidi}]`);
  }
  let pitch = originalPitch;
  let octavesShifted = 0;
  while (pitch > hi && pitch - 12 >= lo) {
    pitch -= 12;
    octavesShifted -= 1;
  }
  while (pitch < lo && pitch + 12 <= hi) {
    pitch += 12;
    octavesShifted += 1;
  }
  let hardClamped = false;
  if (pitch > hi) {
    pitch = hi;
    hardClamped = true;
  } else if (pitch < lo) {
    pitch = lo;
    hardClamped = true;
  }
  return {
    pitch,
    originalPitch,
    octavesShifted,
    clamped: pitch !== originalPitch,
    hardClamped,
  };
}

/** Clamps a MIDI pitch into an instrument's valid range (e.g. vibes <= MIDI 89) by octaves. */
export function clampPitchForInstrument(pitchOrName, instrumentId, customRange = null) {
  const spec = INSTRUMENTS[instrumentId] || TOUCH_INSTRUMENTS[instrumentId];
  if (!spec && !customRange) {
    throw new Error(`Unknown instrument "${instrumentId}" for MIDI range guard.`);
  }
  const lo = customRange ? customRange[0] : (spec.lowMidi ?? spec.minMidi);
  const hi = customRange ? customRange[1] : (spec.highMidi ?? spec.maxMidi);
  return {
    instrument: instrumentId,
    lowMidi: lo,
    highMidi: hi,
    ...clampPitchToRange(pitchOrName, lo, hi),
  };
}

/** Walks tracks in a song and auto-octaves any note outside `track.range`. */
export function guardTrackNoteRanges(tracks) {
  const adjustments = [];
  const nextTracks = (Array.isArray(tracks) ? tracks : []).map((track) => {
    if (!Array.isArray(track?.range) || track.range.length !== 2 || !Array.isArray(track?.notes)) {
      return track;
    }
    const [lo, hi] = track.range;
    const notes = track.notes.map((note) => {
      const res = clampPitchToRange(note.pitch, lo, hi);
      if (res.clamped) {
        adjustments.push({
          trackId: track.id,
          noteId: note.id,
          on: note.on,
          from: res.originalPitch,
          to: res.pitch,
          octavesShifted: res.octavesShifted,
          range: [lo, hi],
        });
      }
      return res.clamped ? { ...note, pitch: res.pitch } : note;
    });
    return { ...track, notes };
  });
  return { tracks: nextTracks, adjustments };
}

/** Parses score24-style cue flags ("pulse=low hush swell") or structured object/array. */
export function parseCueFlags(input) {
  let tokens = [];
  if (typeof input === 'string') {
    tokens = input.trim().split(/\s+/).filter(Boolean);
  } else if (Array.isArray(input)) {
    tokens = input.map((t) => String(t ?? '').trim()).filter(Boolean);
  } else if (input && typeof input === 'object') {
    if (input.pulse && input.pulse !== 'none') tokens.push(`pulse=${String(input.pulse).trim()}`);
    if (Array.isArray(input.flags)) {
      for (const f of input.flags) tokens.push(String(f).trim());
    } else {
      for (const flag of CUE_FLAGS) {
        if (input[flag]) tokens.push(flag);
      }
    }
  }

  let pulse = null;
  const flags = [];
  const unknown = [];
  for (const rawTok of tokens) {
    const tok = rawTok.toLowerCase();
    if (tok.startsWith('pulse=')) {
      const mode = tok.slice('pulse='.length);
      if (!PULSE_MODES.includes(mode)) {
        unknown.push(rawTok);
      } else {
        pulse = mode === 'none' ? null : mode;
      }
    } else if (CUE_FLAGS.includes(tok)) {
      if (!flags.includes(tok)) flags.push(tok);
    } else {
      unknown.push(rawTok);
    }
  }
  const normalizedTokens = [...(pulse ? [`pulse=${pulse}`] : []), ...flags];
  return {
    pulse,
    flags,
    tokens: normalizedTokens,
    text: normalizedTokens.join(' '),
    unknown,
  };
}

/** Formats parsed cue flags or raw input into canonical score24 flag text. */
export function formatCueFlags(input) {
  return parseCueFlags(input).text;
}

/** Built-in under-narration score presets modeled after the proven Shorts catalog. */
export const UNDER_NARRATION_PRESETS = Object.freeze({
  'science-wonder': Object.freeze({
    id: 'science-wonder',
    label: 'Science & Wonder',
    description: 'Cosmic and deep-nature awe: airy high strings, quiet drones, celesta and harp touches in pauses, hush on the twist, warm choir payoff.',
    bpm: 62,
    touch: 'celesta',
    touch2: 'harp',
    pad: 'strings',
    logoChord: 'Dadd9',
    seed: 2726,
    brief: 'Science wonder under narration: airy strings, quiet drone, sparkling celesta touches in pauses, a hush at the turn, and a warm choir swell.',
    arc: Object.freeze({
      hook: { label: 'wonder', chord: 'Dm', intensity: 0.3, flags: 'airy drone' },
      setup: [
        { label: 'discovery', chord: 'Bb', intensity: 0.35, flags: 'airy' },
        { label: 'mechanism', chord: 'F', intensity: 0.35, flags: 'pulse=pizz' },
        { label: 'scale', chord: 'C', intensity: 0.35, flags: 'airy drone' },
        { label: 'deepening', chord: 'Gm', intensity: 0.35, flags: 'drone' },
      ],
      turn: { label: 'TURN: reveal', chord: 'Dm', intensity: 0.45, flags: 'hush' },
      payoff: { label: 'payoff', chord: 'F', intensity: 0.55, flags: 'swell choir' },
      reflection: { label: 'reflection', chord: 'C', intensity: 0.45, flags: 'choir' },
      cta: { label: 'CTA', chord: 'D', intensity: 0.4, flags: '' },
    }),
  }),
  'epic-survival': Object.freeze({
    id: 'epic-survival',
    label: 'Epic Survival',
    description: 'High-stakes true stories: cold icy drone, low bass pulse during peril, tense hush at the brink, heroic swell and choir at the rescue.',
    bpm: 58,
    touch: 'piano',
    touch2: 'celesta',
    pad: 'soft',
    logoChord: 'Dadd9',
    seed: 2713,
    brief: 'Epic survival under narration: icy drone and low strings, steady low pulse through danger, a held hush at the crisis, then a warm heroic choir swell.',
    arc: Object.freeze({
      hook: { label: 'peril', chord: 'Dm', intensity: 0.3, flags: 'airy drone' },
      setup: [
        { label: 'trapped', chord: 'Bb', intensity: 0.35, flags: 'drone' },
        { label: 'crisis', chord: 'Gm', intensity: 0.4, flags: 'pulse=low' },
        { label: 'endurance', chord: 'Dm', intensity: 0.35, flags: 'pulse=low drone' },
        { label: 'storm', chord: 'Bb', intensity: 0.4, flags: 'pulse=low' },
      ],
      turn: { label: 'TURN: breakthrough', chord: 'F', intensity: 0.5, flags: 'swell' },
      payoff: { label: 'survival', chord: 'D', intensity: 0.55, flags: 'swell choir' },
      reflection: { label: 'meaning', chord: 'G', intensity: 0.45, flags: 'choir' },
      cta: { label: 'CTA', chord: 'D', intensity: 0.4, flags: '' },
    }),
  }),
  'tender-story': Object.freeze({
    id: 'tender-story',
    label: 'Tender Story',
    description: 'Human kindness and quiet courage: soft held piano and cellos, gentle harp and celesta touches in pauses, hushed ache, warm choir close.',
    bpm: 60,
    touch: 'harp',
    touch2: 'celesta',
    pad: 'soft',
    logoChord: 'Cadd9',
    seed: 2719,
    brief: 'Tender storytelling under narration: warm low piano and cellos, delicate harp touches in the pauses, a quiet hush for the hardship, and a heartfelt choir close.',
    arc: Object.freeze({
      hook: { label: 'warm opening', chord: 'C', intensity: 0.3, flags: '' },
      setup: [
        { label: 'hardship', chord: 'Am', intensity: 0.25, flags: 'hush' },
        { label: 'care', chord: 'F', intensity: 0.3, flags: '' },
        { label: 'waiting', chord: 'G', intensity: 0.35, flags: 'airy' },
        { label: 'quiet hope', chord: 'Am', intensity: 0.3, flags: 'drone' },
      ],
      turn: { label: 'TURN: kindness', chord: 'F', intensity: 0.5, flags: 'swell' },
      payoff: { label: 'heartfelt payoff', chord: 'C', intensity: 0.55, flags: 'swell choir' },
      reflection: { label: 'remembered', chord: 'F', intensity: 0.45, flags: 'choir' },
      cta: { label: 'CTA', chord: 'C', intensity: 0.4, flags: '' },
    }),
  }),
  'playful-nature': Object.freeze({
    id: 'playful-nature',
    label: 'Playful Nature',
    description: 'Curious wildlife and quirky facts: bouncy pizzicato pulse, marimba and vibraphone touches in pauses (auto-clamped <= MIDI 89), brief quiet turn, joyful close.',
    bpm: 84,
    touch: 'marimba',
    touch2: 'vibes',
    pad: 'strings',
    logoChord: 'Gadd9',
    seed: 2729,
    brief: 'Playful nature under narration: bouncy pizzicato pulse, cheerful marimba and vibraphone touches in the pauses, a brief hush, and a warm joyful close.',
    arc: Object.freeze({
      hook: { label: 'playful hook', chord: 'G', intensity: 0.35, flags: 'pulse=pizz' },
      setup: [
        { label: 'curious habit', chord: 'Em', intensity: 0.35, flags: 'airy' },
        { label: 'clever trick', chord: 'C', intensity: 0.4, flags: 'pulse=pizz' },
        { label: 'in action', chord: 'D', intensity: 0.4, flags: 'pulse=pizz' },
        { label: 'surprise detail', chord: 'Em', intensity: 0.35, flags: 'pulse=tick' },
      ],
      turn: { label: 'TURN: twist', chord: 'Am', intensity: 0.3, flags: 'hush' },
      payoff: { label: 'joyful payoff', chord: 'C', intensity: 0.5, flags: 'swell choir' },
      reflection: { label: 'nature wonder', chord: 'G', intensity: 0.45, flags: 'choir' },
      cta: { label: 'CTA', chord: 'G', intensity: 0.4, flags: '' },
    }),
  }),
});

export const UNDER_NARRATION_PRESET_IDS = Object.freeze(Object.keys(UNDER_NARRATION_PRESETS));

/** Returns a fresh copy of a named preset, or throws on unknown preset id. */
export function getUnderNarrationPreset(presetId) {
  const id = String(presetId ?? '').trim();
  const preset = UNDER_NARRATION_PRESETS[id];
  if (!preset) {
    throw new Error(`Unknown under-narration score preset "${id}". Choose one of: ${UNDER_NARRATION_PRESET_IDS.join(', ')}.`);
  }
  return {
    id: preset.id,
    label: preset.label,
    description: preset.description,
    bpm: preset.bpm,
    touch: preset.touch,
    touch2: preset.touch2,
    pad: preset.pad,
    logoChord: preset.logoChord,
    seed: preset.seed,
    brief: preset.brief,
  };
}

/** Extracts a normalized lines array from either a timings.json object or a bare lines array. */
export function normalizeTimingsLines(timings) {
  const raw = Array.isArray(timings) ? timings : timings?.lines;
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error('Timings must contain a non-empty "lines" array with { start, end } seconds.');
  }
  const lines = raw.map((item, idx) => {
    const start = Number(item?.start);
    const end = Number(item?.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
      throw new Error(`Timing line ${idx + 1} must have valid numeric start >= 0 and end > start.`);
    }
    return {
      index: idx,
      line: idx + 1,
      id: String(item?.line || item?.id || `s${String(idx + 1).padStart(2, '0')}`),
      text: String(item?.text || ''),
      start: round4(start),
      end: round4(end),
      moodClip: String(item?.mood_clip || item?.moodClip || ''),
    };
  });
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i].start < lines[i - 1].start) {
      throw new Error(`Timing lines must be sorted by start time (line ${i + 1} starts before line ${i}).`);
    }
  }
  return lines;
}

/**
 * Generates a per-sentence cue array from one of the 4 presets to fit `lineCount` spoken lines.
 * Automatically places the emotional turn around ~60% of the script, payoff near the end, and CTA on the last line.
 */
export function buildCuesFromPreset(presetId, linesOrCount, overrides = {}) {
  const id = String(presetId || 'science-wonder').trim();
  const preset = UNDER_NARRATION_PRESETS[id];
  if (!preset) {
    throw new Error(`Unknown under-narration score preset "${id}". Choose one of: ${UNDER_NARRATION_PRESET_IDS.join(', ')}.`);
  }
  const lines = typeof linesOrCount === 'number'
    ? Array.from({ length: Math.max(1, Math.round(linesOrCount)) }, (_, i) => ({ line: i + 1, text: '' }))
    : normalizeTimingsLines(linesOrCount);
  const n = lines.length;
  const { arc } = preset;

  const turnIdx = n >= 4 ? Math.max(2, Math.floor(n * 0.6)) : (n >= 2 ? 1 : 0);
  const payoffIdx = n >= 3 ? n - 2 : (n === 2 ? 1 : 0);
  const reflectionIdx = n >= 6 ? n - 2 : -1;
  const actualPayoffIdx = reflectionIdx >= 0 ? n - 3 : payoffIdx;

  const cues = [];
  for (let i = 0; i < n; i += 1) {
    let tmpl;
    if (i === 0) {
      tmpl = arc.hook;
    } else if (i === n - 1 && n >= 2) {
      tmpl = arc.cta;
    } else if (i === turnIdx) {
      tmpl = arc.turn;
    } else if (i === actualPayoffIdx) {
      tmpl = arc.payoff;
    } else if (i === reflectionIdx) {
      tmpl = arc.reflection;
    } else {
      tmpl = arc.setup[(i - 1) % arc.setup.length];
    }
    const lineText = String(lines[i]?.text || '').trim();
    const label = lineText ? `${tmpl.label}: ${lineText.slice(0, 32)}` : tmpl.label;
    cues.push({
      line: i + 1,
      label,
      chord: tmpl.chord,
      intensity: tmpl.intensity,
      flags: tmpl.flags,
    });
  }

  return {
    title: String(overrides.title || preset.label),
    preset: preset.id,
    seed: Number.isInteger(overrides.seed) ? overrides.seed : preset.seed,
    bpm: overrides.bpm !== undefined ? Number(overrides.bpm) : preset.bpm,
    touch: overrides.touch || preset.touch,
    touch2: overrides.touch2 !== undefined ? overrides.touch2 : preset.touch2,
    pad: overrides.pad || preset.pad,
    logoChord: overrides.logoChord || overrides.logo_chord || preset.logoChord,
    droneAll: overrides.droneAll || overrides.drone_all || '',
    scale: overrides.scale || null,
    motif: overrides.motif || null,
    brief: overrides.brief || preset.brief,
    cues,
  };
}

/** Normalizes a single cue entry from either an object or a spec24 tuple [line, label, chord, intensity, flags]. */
function normalizeCueRow(row, index) {
  if (Array.isArray(row)) {
    const [line, label, chord, intensity, flags = ''] = row;
    return {
      line: Number(line),
      label: String(label ?? `cue ${index + 1}`).trim() || `cue ${index + 1}`,
      chord: String(chord ?? '').trim(),
      intensity: Number(intensity),
      flags: formatCueFlags(flags),
      rawFlags: flags,
    };
  }
  if (row && typeof row === 'object') {
    const rawFlags = row.flags !== undefined ? row.flags : (row.pulse ? { pulse: row.pulse } : '');
    return {
      line: row.line !== undefined ? Number(row.line) : index + 1,
      label: String(row.label ?? row.feeling ?? `cue ${index + 1}`).trim() || `cue ${index + 1}`,
      chord: String(row.chord ?? '').trim(),
      intensity: row.intensity !== undefined ? Number(row.intensity) : Number(row.strength),
      flags: formatCueFlags(rawFlags),
      rawFlags,
    };
  }
  return { line: NaN, label: '', chord: '', intensity: NaN, flags: '', rawFlags: '' };
}

/** Applies preset defaults and normalizes aliases (snake_case & tuple cues) into a canonical spec object. */
export function normalizeUnderNarrationSpec(spec = {}, { lines = null } = {}) {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    throw new Error('Under-narration score spec must be an object.');
  }
  const presetId = spec.preset ? String(spec.preset).trim() : '';
  const preset = presetId && UNDER_NARRATION_PRESETS[presetId] ? UNDER_NARRATION_PRESETS[presetId] : null;
  let generated = null;
  if ((!Array.isArray(spec.cues) || spec.cues.length === 0) && preset && lines) {
    generated = buildCuesFromPreset(preset.id, lines, spec);
  }
  const cuesRaw = Array.isArray(spec.cues) && spec.cues.length ? spec.cues : (generated?.cues || []);
  return {
    title: String(spec.title || generated?.title || preset?.label || 'Under-Narration Score').trim(),
    preset: presetId || '',
    seed: spec.seed !== undefined ? Number(spec.seed) : (preset?.seed ?? 2701),
    bpm: spec.bpm !== undefined ? Number(spec.bpm) : (preset?.bpm ?? 64),
    touch: String(spec.touch ?? preset?.touch ?? 'celesta').trim(),
    touch2: String(spec.touch2 ?? preset?.touch2 ?? '').trim(),
    pad: String(spec.pad ?? preset?.pad ?? 'strings').trim(),
    logoChord: String(spec.logoChord ?? spec.logo_chord ?? preset?.logoChord ?? 'Dadd9').trim(),
    droneAll: String(spec.droneAll ?? spec.drone_all ?? '').trim(),
    scale: spec.scale ?? null,
    motif: spec.motif ?? null,
    brief: String(spec.brief ?? preset?.brief ?? 'Original orchestral score under narration.').trim(),
    cues: cuesRaw.map((row, idx) => normalizeCueRow(row, idx)),
  };
}

/**
 * Validates an under-narration cue spec (matching score24/spec24 conventions).
 * Returns { valid, errors, warnings, normalized }.
 */
export function validateUnderNarrationSpec(spec, { timings = null, lines = null } = {}) {
  const errors = [];
  const warnings = [];
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    return { valid: false, errors: ['Score spec must be a JSON object.'], warnings, normalized: null };
  }

  let parsedLines = null;
  if (lines || timings) {
    try {
      parsedLines = normalizeTimingsLines(lines || timings);
    } catch (err) {
      errors.push(err.message);
    }
  }

  if (spec.preset !== undefined && spec.preset !== '' && !(String(spec.preset).trim() in UNDER_NARRATION_PRESETS)) {
    errors.push(`Unknown preset "${spec.preset}". Choose one of: ${UNDER_NARRATION_PRESET_IDS.join(', ')}.`);
  }

  const normalized = normalizeUnderNarrationSpec(spec, { lines: parsedLines });

  if (!normalized.title) errors.push('Score spec requires a non-empty "title".');
  if (!Number.isInteger(normalized.seed) || normalized.seed < 0) {
    errors.push(`"seed" must be a non-negative integer (got ${normalized.seed}).`);
  }
  if (!Number.isFinite(normalized.bpm) || normalized.bpm < 40 || normalized.bpm > 200) {
    errors.push(`"bpm" must be between 40 and 200 (got ${normalized.bpm}).`);
  }
  if (!TOUCH_INSTRUMENTS[normalized.touch]) {
    errors.push(`Unknown "touch" instrument "${normalized.touch}". Allowed: ${TOUCH_INSTRUMENT_IDS.join(', ')}.`);
  }
  if (normalized.touch2 && !TOUCH_INSTRUMENTS[normalized.touch2]) {
    errors.push(`Unknown "touch2" instrument "${normalized.touch2}". Allowed: ${TOUCH_INSTRUMENT_IDS.join(', ')}.`);
  }
  if (!PAD_STYLES.includes(normalized.pad)) {
    errors.push(`"pad" must be one of ${PAD_STYLES.join(', ')} (got "${normalized.pad}").`);
  }
  try {
    parseChord(normalized.logoChord);
  } catch (err) {
    errors.push(`Invalid "logoChord": ${err.message}`);
  }
  if (normalized.droneAll && !(normalized.droneAll in NOTE_PITCH_CLASS)) {
    errors.push(`Invalid "droneAll" pitch class "${normalized.droneAll}".`);
  }
  if (normalized.scale !== null) {
    if (!Array.isArray(normalized.scale) || !normalized.scale.length || normalized.scale.some((pc) => !Number.isInteger(pc) || pc < 0 || pc > 11)) {
      errors.push('"scale" must be a non-empty array of pitch-class integers 0..11.');
    }
  }
  if (normalized.motif !== null) {
    if (!Array.isArray(normalized.motif) || !normalized.motif.length) {
      errors.push('"motif" must be a non-empty array of note names or MIDI pitches.');
    } else {
      for (const [idx, note] of normalized.motif.entries()) {
        try {
          parsePitch(note);
        } catch (err) {
          errors.push(`motif[${idx}]: ${err.message}`);
        }
      }
    }
  }

  if (!normalized.cues.length) {
    errors.push('Score spec must include at least one cue in "cues".');
  } else {
    let prevLine = 0;
    for (let i = 0; i < normalized.cues.length; i += 1) {
      const cue = normalized.cues[i];
      if (!Number.isInteger(cue.line) || cue.line < 1) {
        errors.push(`Cue ${i + 1}: "line" must be a positive integer >= 1.`);
      } else {
        if (i === 0 && cue.line !== 1) {
          warnings.push(`First cue starts at line ${cue.line} instead of line 1; cue 1 will still begin at 0.0 s.`);
        }
        if (cue.line <= prevLine) {
          errors.push(`Cue ${i + 1}: "line" (${cue.line}) must be strictly greater than previous cue line (${prevLine}).`);
        }
        if (parsedLines && cue.line > parsedLines.length) {
          errors.push(`Cue ${i + 1}: references line ${cue.line}, but timings only have ${parsedLines.length} lines.`);
        }
        prevLine = cue.line;
      }
      try {
        parseChord(cue.chord);
      } catch (err) {
        errors.push(`Cue ${i + 1}: ${err.message}`);
      }
      if (!Number.isFinite(cue.intensity) || cue.intensity < 0 || cue.intensity > 1) {
        errors.push(`Cue ${i + 1}: "intensity" must be between 0 and 1 (got ${cue.intensity}).`);
      }
      const parsedFlags = parseCueFlags(cue.rawFlags);
      if (parsedFlags.unknown.length) {
        errors.push(`Cue ${i + 1}: unknown cue flag(s): ${parsedFlags.unknown.join(', ')}. Allowed flags: ${CUE_FLAGS.join(', ')}, pulse=${PULSE_MODES.join('|')}.`);
      }
    }
  }

  // Strip helper property rawFlags from normalized cues.
  const cleanNormalized = {
    ...normalized,
    cues: normalized.cues.map(({ rawFlags: _raw, ...rest }) => rest),
  };

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    normalized: cleanNormalized,
  };
}

/**
 * Pure timing alignment (matching score24.py):
 * - First cue starts at 0.0 s; every subsequent cue starts 0.275 s before its sentence start.
 * - total = round2(last_end + 3.5); logo build = round2(last_end + 0.1); clock ends at total - tail (1.0 s).
 * - Each cue gets a whole number of beats at its own tempo so cue transitions land on their exact second.
 */
export function alignCuesToTimings(cuesInput, timings, {
  bpm = 64,
  leadSeconds = CUE_LEAD_SECONDS,
  outroHoldSeconds = OUTRO_HOLD_SECONDS,
  logoOffsetSeconds = LOGO_BUILD_OFFSET_SECONDS,
  tailSeconds = CLOCK_TAIL_SECONDS,
} = {}) {
  const lines = normalizeTimingsLines(timings);
  const cuesRaw = Array.isArray(cuesInput) ? cuesInput.map((row, idx) => normalizeCueRow(row, idx)) : [];
  if (!cuesRaw.length) throw new Error('At least one cue is required for timing alignment.');

  const lastEnd = lines[lines.length - 1].end;
  const total = round2(lastEnd + outroHoldSeconds);
  const logo = round2(lastEnd + logoOffsetSeconds);
  const tail = Number(tailSeconds);
  const clockEnd = round2(total - tail);
  if (!(clockEnd > 0)) throw new Error('Total duration must exceed tail_seconds.');

  const starts = cuesRaw.map((cue, idx) => {
    if (idx === 0 && cue.line === 1) return 0.0;
    if (idx === 0) return 0.0;
    const lineObj = lines[cue.line - 1];
    if (!lineObj) {
      throw new Error(`Cue ${idx + 1} references line ${cue.line}, but timings have only ${lines.length} lines.`);
    }
    return round2(Math.max(0, lineObj.start - leadSeconds));
  });

  for (let i = 1; i < starts.length; i += 1) {
    if (starts[i] <= starts[i - 1]) {
      throw new Error(`Aligned cue ${i + 1} start (${starts[i]} s) is not after cue ${i} start (${starts[i - 1]} s).`);
    }
    if (starts[i] >= clockEnd) {
      throw new Error(`Aligned cue ${i + 1} start (${starts[i]} s) falls at or after clock end (${clockEnd} s).`);
    }
  }

  let beatCursor = 0;
  const tempo = [];
  const knots = [];
  const segments = [];
  const alignedCues = [];

  for (let k = 0; k < cuesRaw.length; k += 1) {
    const cue = cuesRaw[k];
    const sid = `c${String(k + 1).padStart(2, '0')}`;
    const start = starts[k];
    const end = k + 1 < starts.length ? starts[k + 1] : total;
    const segEnd = Math.min(end, clockEnd);
    const segDur = segEnd - start;
    if (!(segDur > 0)) {
      throw new Error(`Cue ${sid} has non-positive clock duration (${start}..${segEnd}).`);
    }
    const beats = Math.max(1, Math.round((segDur * bpm) / 60));
    const segBpm = round4((beats * 60) / segDur);
    const startBeat = beatCursor;
    const endBeat = beatCursor + beats;

    if (!tempo.length || Math.abs(tempo[tempo.length - 1][1] - segBpm) > 1e-9) {
      tempo.push([startBeat, segBpm]);
    }
    knots.push({ beat: startBeat, sec: start, bpm: segBpm });
    segments.push({
      id: sid,
      start_bar: startBeat,
      bars: beats,
      intent: `${cue.label} (${cue.chord})`,
    });
    alignedCues.push({
      id: sid,
      index: k,
      line: cue.line,
      label: cue.label,
      chord: cue.chord,
      intensity: cue.intensity,
      flags: cue.flags,
      parsedFlags: parseCueFlags(cue.rawFlags),
      start,
      end,
      clockEnd: round4(segEnd),
      duration: round4(end - start),
      clockDuration: round4(segDur),
      startBeat,
      endBeat,
      beats,
      bpm: segBpm,
    });
    beatCursor = endBeat;
  }

  const secToBeat = (seconds) => {
    let best = knots[0];
    for (const knot of knots) {
      if (knot.sec <= seconds + 1e-9) best = knot;
    }
    return round4(best.beat + ((seconds - best.sec) * best.bpm) / 60);
  };

  const beatToSec = (beat) => {
    let best = knots[0];
    for (const knot of knots) {
      if (knot.beat <= beat + 1e-9) best = knot;
    }
    return round4(best.sec + ((beat - best.beat) * 60) / best.bpm);
  };

  return {
    lastEnd: round4(lastEnd),
    total,
    tail,
    clockEnd,
    logo,
    logoBeat: secToBeat(logo),
    totalBeats: beatCursor,
    tempo,
    knots,
    segments,
    cues: alignedCues,
    secToBeat,
    beatToSec,
  };
}

/** True when `timeSeconds` falls inside any spoken sentence (with score24 safety pads). */
export function isDuringSpeech(timeSeconds, timings, {
  padBefore = SPEAKING_PAD_BEFORE_SECONDS,
  padAfter = SPEAKING_PAD_AFTER_SECONDS,
} = {}) {
  const lines = normalizeTimingsLines(timings);
  const t = Number(timeSeconds);
  return lines.some((line) => t >= line.start - padBefore && t <= line.end + padAfter);
}

/**
 * Pure pause-gap extractor from timings.json so melodic touches land ONLY in pauses
 * between spoken lines (and optionally the logo build), never clashing with narration.
 */
export function extractPauseGaps(timings, {
  windowStart = 0,
  windowEnd = Infinity,
  logoStart = null,
  padBefore = PAUSE_PAD_BEFORE_SECONDS,
  padAfter = PAUSE_PAD_AFTER_SECONDS,
  minGap = MIN_PAUSE_GAP_SECONDS,
  includeLogoTail = false,
  outroHoldSeconds = OUTRO_HOLD_SECONDS,
  tailSeconds = CLOCK_TAIL_SECONDS,
} = {}) {
  const lines = normalizeTimingsLines(timings);
  const lastEnd = lines[lines.length - 1].end;
  const effectiveLogo = logoStart === null || logoStart === undefined
    ? round2(lastEnd + LOGO_BUILD_OFFSET_SECONDS)
    : Number(logoStart);

  const edges = [{ a: 0.0, b: lines[0].start, afterLine: 0, beforeLine: 1 }];
  for (let i = 0; i < lines.length - 1; i += 1) {
    edges.push({ a: lines[i].end, b: lines[i + 1].start, afterLine: i + 1, beforeLine: i + 2 });
  }

  const gaps = [];
  for (const edge of edges) {
    const start = Math.max(edge.a + padBefore, windowStart);
    const end = Math.min(edge.b - padAfter, windowEnd, effectiveLogo);
    if (end - start >= minGap) {
      gaps.push({
        start: round4(start),
        end: round4(end),
        duration: round4(end - start),
        afterLine: edge.afterLine,
        beforeLine: edge.beforeLine,
        kind: 'pause',
      });
    }
  }

  if (includeLogoTail) {
    const total = round2(lastEnd + outroHoldSeconds);
    const clockEnd = round2(total - tailSeconds);
    const start = Math.max(effectiveLogo, windowStart);
    const end = Math.min(clockEnd, windowEnd);
    if (end - start >= minGap) {
      gaps.push({
        start: round4(start),
        end: round4(end),
        duration: round4(end - start),
        afterLine: lines.length,
        beforeLine: null,
        kind: 'logo',
      });
    }
  }

  return gaps;
}

function voiceChord(symbol) {
  const { rootPc: root, intervals: q } = parseChord(symbol);
  const r2 = nearestPitchAtOrAbove(root, parsePitch('E1'));
  const vcRoot = nearestPitchAtOrAbove(root, parsePitch('C3'));
  const vc = [vcRoot, vcRoot + 7];
  const third = q.length > 1 ? q[1] : 7;
  const va = [nearestPitchAtOrAbove((root + third) % 12, parsePitch('E4'))];
  const vnSet = new Set([
    nearestPitchAtOrAbove((root + q[q.length > 2 ? 2 : 1]) % 12, parsePitch('G4')),
    nearestPitchAtOrAbove((root + (q.includes(14) ? 14 : q[q.length - 1])) % 12, parsePitch('A4')),
  ]);
  const vn = [...vnSet].sort((a, b) => a - b);
  return { r2, vc, va, vn, root, q };
}

/**
 * Pure music-production/v1 composer for under-narration Shorts scores (port of score24.py + shortlib.py)
 * with built-in automatic MIDI range octave-clamping on every track (fixing Short 34 vibes > 89).
 */
export function composeUnderNarrationSong(specInput, timings, opts = {}) {
  const lines = normalizeTimingsLines(timings);
  const validation = validateUnderNarrationSpec(specInput, { lines });
  if (!validation.valid) {
    throw new Error(`Invalid under-narration score spec: ${validation.errors.join(' ')}`);
  }
  const spec = validation.normalized;
  const plan = alignCuesToTimings(spec.cues, lines, {
    bpm: spec.bpm,
    leadSeconds: opts.leadSeconds ?? CUE_LEAD_SECONDS,
    outroHoldSeconds: opts.outroHoldSeconds ?? OUTRO_HOLD_SECONDS,
    logoOffsetSeconds: opts.logoOffsetSeconds ?? LOGO_BUILD_OFFSET_SECONDS,
    tailSeconds: opts.tailSeconds ?? CLOCK_TAIL_SECONDS,
  });

  const totalBeats = plan.totalBeats;
  const tracks = new Map();
  const trackOrder = [];
  const harmony = [];
  const rangeAdjustments = [];

  const addTrack = (tid, name, instrId, role, level, {
    pan = 0.0, reverb = -14, offset = 0, bus = null, highpass = null, lowpass = null, mode = 'active_rms',
  } = {}) => {
    const inst = INSTRUMENTS[instrId];
    if (!inst) throw new Error(`Unknown instrument "${instrId}" for track "${tid}".`);
    const track = {
      id: tid,
      name,
      role,
      engine: 'soundfont',
      program: inst.gmProgram,
      bank: 0,
      patch: { bank: inst.patchBank, program: inst.patchProgram },
      range: [inst.lowMidi, inst.highMidi],
      notes: [],
      performance: { notes: {} },
      mix: { level_dbfs: level, level_mode: mode, pan, reverb_db: reverb, space: 'hall' },
      _instr: instrId,
      _count: 0,
      _seenOnPitch: new Set(),
    };
    if (inst.soundfont) track.soundfont = inst.soundfont;
    if (offset) track.performance.offset_ms = offset;
    if (bus) track.mix.bus = bus;
    if (highpass) track.mix.highpass = highpass;
    if (lowpass) track.mix.lowpass = lowpass;
    tracks.set(tid, track);
    trackOrder.push(tid);
    return track;
  };

  const addNote = (tid, on, dur, pitchOrName, vel, gate = 1.0) => {
    const track = tracks.get(tid);
    if (!track) throw new Error(`Unknown track "${tid}".`);
    const onBeat = round4(on);
    if (onBeat < -1e-9 || onBeat >= totalBeats - 1e-4) return null;
    const safeOn = Math.max(0, onBeat);
    const safeDur = round4(Math.min(Math.max(0.05, dur), totalBeats - safeOn));
    if (safeDur <= 0.001) return null;

    const guarded = clampPitchForInstrument(pitchOrName, track._instr, track.range);
    if (guarded.clamped) {
      rangeAdjustments.push({
        trackId: tid,
        instrument: track._instr,
        on: safeOn,
        from: guarded.originalPitch,
        to: guarded.pitch,
        octavesShifted: guarded.octavesShifted,
        range: [...track.range],
      });
    }
    const key = `${safeOn.toFixed(4)}:${guarded.pitch}`;
    if (track._seenOnPitch.has(key)) return null;
    track._seenOnPitch.add(key);

    const nid = `${tid}_${String(track._count).padStart(4, '0')}`;
    track._count += 1;
    track.notes.push({ id: nid, on: safeOn, duration: safeDur, pitch: guarded.pitch });
    track.performance.notes[nid] = {
      velocity: Math.max(1, Math.min(127, Math.round(vel))),
      gate,
    };
    return nid;
  };

  const addDyn = (tid, ...points) => {
    const track = tracks.get(tid);
    if (!track) return;
    if (!track.performance.dynamics) track.performance.dynamics = [];
    for (const [b, v] of points) {
      const clampedBeat = Math.max(0, Math.min(totalBeats - 0.001, round4(b)));
      const clampedVal = Math.max(1, Math.min(127, Math.round(v)));
      track.performance.dynamics.push([clampedBeat, clampedVal]);
    }
  };

  const addHarmony = (beat, symbol) => {
    const k = Math.floor(beat + 1e-9);
    harmony.push({ bar: k + 1, beat: round4(Math.max(0, beat - k)), symbol });
  };

  const addPedal = (tid, changes, endBeat = totalBeats) => {
    const track = tracks.get(tid);
    if (!track || !changes.length) return;
    if (!track.performance.cc) track.performance.cc = [];
    for (let i = 0; i < changes.length; i += 1) {
      const b = changes[i];
      if (i > 0 && b - 0.02 >= 0) track.performance.cc.push([round4(b - 0.02), 64, 0]);
      if (b + 0.06 < endBeat) track.performance.cc.push([round4(b + 0.06), 64, 110]);
    }
    if (endBeat - 0.01 > 0) track.performance.cc.push([round4(endBeat - 0.01), 64, 0]);
  };

  // Register standard orchestral under-narration tracks (score24.py lines 75-92).
  addTrack('vn2', 'Violins (pad)', 'violins', 'harmony', -29.0, { pan: -0.25, offset: -90 });
  addTrack('va', 'Violas (pad)', 'violas', 'harmony', -29.0, { pan: 0.2, offset: -90 });
  addTrack('vc', 'Cellos (pad)', 'cellos', 'harmony', -28.0, { pan: 0.35, offset: -90 });
  addTrack('cb', 'Double basses', 'contrabass', 'bass', -30.0, { pan: 0.45, offset: -60, highpass: 25 });
  addTrack('vhi', 'Violins (airy, high)', 'violins', 'texture', -33.0, { pan: -0.4, offset: -90 });
  addTrack('ch', 'Choir "ah" (MS Basic)', 'choir', 'harmony', -29.0, { pan: 0.0, reverb: -10 });
  addTrack('lo', 'Low pulse: double bass pizzicato', 'contrabass_pizz', 'rhythm', -27.0, { pan: 0.05, reverb: -16, highpass: 25 });
  addTrack('lo2', 'Low pulse: cello pizzicato', 'cellos_pizz', 'rhythm', -29.0, { pan: 0.2, reverb: -15 });
  addTrack('tick', 'Clock tick (celesta, very soft)', 'celesta', 'accent', -38.0, { pan: 0.3, reverb: -12 });
  addTrack('hn', 'Horn (soft swell)', 'horn', 'harmony', -31.0, { pan: -0.1, offset: -80 });
  addTrack('tch', `Touches in the pauses (${spec.touch})`, spec.touch, 'melody', -25.0, { pan: -0.1, reverb: -10, bus: 'lead' });
  if (spec.touch2) {
    addTrack('tch2', `Touches (${spec.touch2})`, spec.touch2, 'texture', -28.0, { pan: 0.35, reverb: -9 });
  }
  addTrack('pno', 'Piano (low, held)', 'piano', 'harmony', -29.0, { pan: -0.05, reverb: -12, lowpass: 5000 });
  addTrack('hp', 'Harp (logo)', 'harp', 'texture', -27.0, { pan: -0.45, reverb: -10 });
  if (spec.droneAll) {
    addTrack('dr', 'Drone (cellos, Sa-Pa)', 'cellos', 'texture', -31.0, { pan: 0.0, offset: -90 });
  }

  const softPad = spec.pad === 'soft';
  const pedalChanges = [];
  let motifCursor = 0;
  const allPauseGaps = extractPauseGaps(lines, { logoStart: plan.logo });
  const touchSpec = TOUCH_INSTRUMENTS[spec.touch];

  for (let k = 0; k < plan.cues.length; k += 1) {
    const cue = plan.cues[k];
    const b0 = cue.startBeat;
    const b1 = cue.endBeat;
    const dur = b1 - b0;
    const { pulse, flags } = cue.parsedFlags;
    const hasFlag = (name) => flags.includes(name);

    addHarmony(b0, cue.chord);

    if (hasFlag('silent')) {
      addNote('vhi', b0 + 0.5 * dur, 0.5 * dur, 'A5', 30);
      addDyn('vhi', [b0, 10], [b0 + 0.5 * dur, 16], [b1 - 0.05, 12]);
      continue;
    }

    const { r2, vc, va, vn, root, q } = voiceChord(cue.chord);
    const lv = 18 + Math.floor(52 * cue.intensity);
    const hold = !hasFlag('hush');

    if (!softPad || cue.intensity >= 0.35) {
      for (const p of vc) addNote('vc', b0, dur, p, 50);
      for (const p of va) addNote('va', b0, dur, p, 50);
      if (hold) {
        for (const p of vn) addNote('vn2', b0, dur, p, 50);
      }
      if (cue.intensity >= 0.3 || hasFlag('drone')) {
        addNote('cb', b0, dur, r2, 50);
      }
      const sw = hasFlag('swell');
      for (const [tid, off] of [['vc', 0], ['va', -4], ['vn2', -6], ['cb', -6]]) {
        const a = Math.max(8, lv + off - (sw ? 14 : 0));
        const z = lv + off + (sw ? 16 : 0);
        addDyn(tid, [b0, a], [b0 + 0.5 * dur, Math.floor((a + z) / 2)], [Math.max(b0 + 0.05, b1 - 0.2), z]);
      }
    } else {
      addNote('pno', b0, dur, r2 + 12, 34);
      addNote('pno', b0 + 0.02, dur - 0.02, vc[1], 28);
      pedalChanges.push(b0);
      for (const p of vc) addNote('vc', b0, dur, p, 50);
      addDyn('vc', [b0, lv - 6], [b0 + 0.5 * dur, lv], [Math.max(b0 + 0.05, b1 - 0.2), lv - 2]);
    }

    if (hasFlag('drone')) {
      addNote('lo2', b0, Math.min(dur, 1.0), vc[0], 30);
    }
    if (hasFlag('airy')) {
      const topInt = q[q.length - 1] !== 14 ? q[q.length - 1] : 0;
      const hi = nearestPitchAtOrAbove((root + topInt) % 12, parsePitch('E5'));
      addNote('vhi', b0, dur, hi, 50);
      addNote('vhi', b0, dur, nearestPitchAtOrAbove(root, parsePitch('G5')), 50);
      addDyn('vhi', [b0, 14], [b0 + 0.5 * dur, 26], [Math.max(b0 + 0.05, b1 - 0.2), 20]);
    }
    if (hasFlag('horn')) {
      addNote('hn', b0, dur, nearestPitchAtOrAbove((root + 7) % 12, parsePitch('G3')), 50);
      addNote('hn', b0, dur, nearestPitchAtOrAbove(root, parsePitch('D4')), 50);
      addDyn('hn', [b0, 12], [b0 + 0.6 * dur, 40], [Math.max(b0 + 0.05, b1 - 0.1), 24]);
    }
    if (hasFlag('choir')) {
      const choirNotes = [
        nearestPitchAtOrAbove(root, parsePitch('C4')),
        nearestPitchAtOrAbove((root + (q[1] ?? 7)) % 12, parsePitch('E4')),
        nearestPitchAtOrAbove((root + q[q.length > 2 ? 2 : 1]) % 12, parsePitch('G4')),
      ];
      for (const p of choirNotes) addNote('ch', b0, dur, p, 34 + Math.floor(18 * cue.intensity));
    }

    // Low pulses (below ~200 Hz) or soft clock tick on each beat.
    if (pulse && pulse !== 'none') {
      let j = 0;
      let bt = b0;
      while (bt < b1 - 0.05) {
        if (pulse === 'low') {
          addNote('lo', bt, 0.6, r2, 40 + Math.floor(10 * cue.intensity));
        } else if (pulse === 'pizz') {
          const altPitch = vc[1] - 12 >= parsePitch('C2') ? vc[1] - 12 : vc[1];
          addNote('lo2', bt, 0.4, j % 2 === 0 ? vc[0] : altPitch, 38 + (j % 2 === 0 ? 4 : 0));
          if (j % 2 === 0) addNote('lo', bt, 0.5, r2, 34);
        } else if (pulse === 'heart') {
          addNote('lo', bt, 0.5, r2, 36);
          if (bt + 0.3 < b1 - 0.05) addNote('lo2', bt + 0.3, 0.4, vc[0], 26);
        } else if (pulse === 'tick') {
          addNote('tick', bt, 0.15, j % 2 === 0 ? 'C7' : 'G6', 22);
          if (j % 2 === 0) addNote('lo', bt, 0.4, r2, 28);
        }
        bt += 1.0;
        j += 1;
      }
    }

    // Melodic touches ONLY in pauses between spoken lines inside this cue (and before logo build).
    const s0 = plan.beatToSec(b0);
    const s1 = plan.beatToSec(b1);
    const pcs = spec.scale ? [...new Set(spec.scale)] : [...new Set(q.map((iv) => (root + iv) % 12))].sort((a, b) => a - b);
    const pool = [];
    for (let p = touchSpec.playLow; p <= touchSpec.playHigh; p += 1) {
      if (pcs.includes(p % 12)) pool.push(p);
    }
    const cueGaps = extractPauseGaps(lines, { windowStart: s0, windowEnd: s1, logoStart: plan.logo });
    for (let gi = 0; gi < cueGaps.length; gi += 1) {
      const gap = cueGaps[gi];
      const gapDur = gap.end - gap.start;
      let count = gapDur < 0.9 ? 2 : 3;
      let notes;
      if (spec.motif) {
        count = gapDur < 0.9 ? 2 : (gapDur < 1.05 ? 3 : 4);
        notes = Array.from({ length: count }, (_, j) => parsePitch(spec.motif[(motifCursor + j) % spec.motif.length]));
        motifCursor += count;
      } else if (pool.length) {
        const span = Math.min(count, pool.length);
        const idx = (k * 2 + gi) % Math.max(1, pool.length - span + 1);
        notes = pool.slice(idx, idx + span);
        if ((k + gi) % 2 === 1) notes.reverse();
      } else {
        notes = [nearestPitchAtOrAbove(root, touchSpec.playLow)];
      }
      const step = gapDur / notes.length;
      for (let j = 0; j < notes.length; j += 1) {
        const on = plan.secToBeat(gap.start + j * step);
        if (on < b1 - 0.05) {
          const touchDur = Math.max(0.5, plan.secToBeat(Math.min(gap.end + 1.2, s1)) - on);
          addNote('tch', on, touchDur, notes[j], 44 - 3 * j);
        }
      }
      if (spec.touch2 && gapDur >= 0.7 && !hasFlag('bubbles')) {
        const on = plan.secToBeat(gap.start);
        const touch2Dur = Math.max(0.5, plan.secToBeat(Math.min(gap.end + 1.5, s1)) - on);
        // Intentionally uses root octave above C5 (just like score24.py); addNote auto-octaves into range (e.g. vibes <= 89)!
        const highPitch = nearestPitchAtOrAbove(root, parsePitch('C5')) + 12;
        addNote('tch2', on, touch2Dur, highPitch, 34);
      }
      if (hasFlag('bubbles') && spec.touch2) {
        for (let j = 0; j < 4; j += 1) {
          const on = plan.secToBeat(gap.start + (j * gapDur) / 4);
          const iv = q[j % q.length];
          const pc = (root + (iv < 12 ? iv : 0)) % 12;
          const bubblePitch = nearestPitchAtOrAbove(pc, parsePitch('C5')) + 12 * Math.floor(j / 3);
          addNote('tch2', on, 0.8, bubblePitch, 30 + 2 * j);
        }
      }
    }
  }

  // Whole-piece Sa-Pa drone when configured.
  if (spec.droneAll) {
    const r = NOTE_PITCH_CLASS[spec.droneAll];
    const baseC3 = nearestPitchAtOrAbove(r, parsePitch('C3'));
    const lowSa = baseC3 - 12 >= parsePitch('C2') ? baseC3 - 12 : baseC3;
    const pa = nearestPitchAtOrAbove((r + 7) % 12, parsePitch('C3'));
    addNote('dr', 0, totalBeats, lowSa, 50);
    addNote('dr', 0, totalBeats, pa, 50);
    addDyn('dr', [0, 10], [plan.secToBeat(3.0), 26], [plan.logoBeat, 28], [Math.max(0.1, totalBeats - 0.5), 14]);
  }

  // Logo / CTA build: rising harp arpeggio over logoChord, choir, low piano, fade to silence.
  const { root: lRoot, q: lq } = voiceChord(spec.logoChord);
  const lb = Math.min(plan.logoBeat, Math.max(0, totalBeats - 0.5));
  addHarmony(lb, spec.logoChord);
  const lThird = lq.length > 1 ? lq[1] : 7;
  const arp = [
    nearestPitchAtOrAbove(lRoot, parsePitch('C3')),
    nearestPitchAtOrAbove((lRoot + 7) % 12, parsePitch('C3')),
    nearestPitchAtOrAbove((lRoot + lThird) % 12, parsePitch('C4')),
    nearestPitchAtOrAbove((lRoot + 2) % 12, parsePitch('E4')),
    nearestPitchAtOrAbove((lRoot + 7) % 12, parsePitch('G4')),
    nearestPitchAtOrAbove(lRoot, parsePitch('C5')),
    nearestPitchAtOrAbove((lRoot + lThird) % 12, parsePitch('E5')),
    nearestPitchAtOrAbove((lRoot + 7) % 12, parsePitch('G5')),
  ];
  const sp = Math.max(0.05, Math.min(0.35, Math.max(0.4, totalBeats - lb - 0.4) / arp.length));
  for (let j = 0; j < arp.length; j += 1) {
    const on = lb + sp * j;
    if (on < totalBeats - 0.05) {
      addNote('hp', on, Math.max(0.5, totalBeats - on), arp[j], 42 - j);
    }
  }
  if (lb + 0.5 < totalBeats - 0.05) {
    for (const p of [
      nearestPitchAtOrAbove(lRoot, parsePitch('C4')),
      nearestPitchAtOrAbove((lRoot + lThird) % 12, parsePitch('E4')),
      nearestPitchAtOrAbove((lRoot + 7) % 12, parsePitch('G4')),
    ]) {
      addNote('ch', lb + 0.5, totalBeats - (lb + 0.5), p, 44);
    }
  }
  addNote('pno', lb, totalBeats - lb, nearestPitchAtOrAbove(lRoot, parsePitch('C2')), 40);
  if (lb + 0.25 < totalBeats - 0.05) {
    addNote('pno', lb + 0.25, totalBeats - (lb + 0.25), nearestPitchAtOrAbove((lRoot + 7) % 12, parsePitch('C3')), 34);
  }
  pedalChanges.push(lb);
  addPedal('pno', [...new Set(pedalChanges)].sort((a, b) => a - b), totalBeats);

  // Fade automation across all active tracks.
  const endSec = plan.beatToSec(totalBeats);
  const fadeStartSec = Math.max(0, Math.min(endSec - 2.6, plan.logo + 2.0));
  const fadeMidSec = Math.max(fadeStartSec + 0.05, endSec - 1.2);
  const fadeAutomation = [
    [0, 0],
    [plan.secToBeat(fadeStartSec), 0],
    [plan.secToBeat(Math.min(fadeMidSec, endSec - 0.05)), -12],
    [round4(totalBeats), -60],
  ];

  const finalTracks = [];
  for (const tid of trackOrder) {
    const t = tracks.get(tid);
    if (!t.notes.length) continue;
    t.notes.sort((a, b) => (a.on - b.on) || (a.pitch - b.pitch));
    if (t.performance.dynamics) {
      const dedup = new Map();
      for (const [b, v] of t.performance.dynamics) {
        if (b >= 0 && b < totalBeats) dedup.set(b, v);
      }
      const sortedDyn = [...dedup.entries()].sort((a, b) => a[0] - b[0]);
      t.performance.dynamics = sortedDyn.length ? sortedDyn : [[0, 64]];
    }
    if (t.performance.cc) {
      t.performance.cc = t.performance.cc
        .filter((c) => c[0] >= 0 && c[0] < totalBeats)
        .sort((a, b) => a[0] - b[0]);
    }
    t.mix.automation = fadeAutomation.map((pt) => [...pt]);
    const cleanTrack = {};
    for (const [key, val] of Object.entries(t)) {
      if (!key.startsWith('_')) cleanTrack[key] = val;
    }
    finalTracks.push(cleanTrack);
  }

  harmony.sort((a, b) => (a.bar - b.bar) || (a.beat - b.beat));

  const decisions = [
    `Each cue is a whole number of beats at its own tempo (about ${Math.round(spec.bpm)} BPM), so every cue starts on its exact second; clock ${plan.clockEnd.toFixed(2)} s + ${plan.tail.toFixed(1)} s tail = ${plan.total.toFixed(1)} s.`,
    `Cues change ${CUE_LEAD_SECONDS} s before sentence starts; under spoken lines only held pads/drones and low pulses below ~200 Hz; melodic touches land only in the pauses between narration lines and in the logo build from ${plan.logo.toFixed(1)} s.`,
    'No drums, no hits; everything fades to silence by the end. Out-of-range instrument notes are auto-shifted by octaves into valid MIDI bounds. Original music, nothing quoted.',
  ];

  const song = {
    schema: 'music-production/v1',
    title: spec.title,
    version: '1.0',
    brief: `${spec.brief} ${plan.total.toFixed(1)} s, under narration.`,
    style: 'orchestral/cinematic',
    clock: {
      bars: totalBeats,
      meter: [1, 4],
      tempo: plan.tempo,
      tail_seconds: plan.tail,
    },
    sections: plan.segments,
    harmony,
    decisions,
    tracks: finalTracks,
    mix: {
      chain: 'bus',
      rules: 2,
      target_lufs: -14,
      c80_db: 4,
    },
  };

  return {
    song,
    spec,
    plan,
    pauseGaps: allPauseGaps,
    rangeAdjustments,
  };
}

/**
 * Pure music-skill report.json checker.
 * Asserts zero failed checks, loudness near target (-14 LUFS), true peak <= ceiling (-1.0 dBTP),
 * zero clipped samples, and optional duration parity.
 */
export function checkMusicSkillReport(report, {
  targetLufs = -14.0,
  lufsTolerance = 1.5,
  maxTruePeakDbtp = -1.0,
  expectedDurationSeconds = null,
  durationToleranceSeconds = 0.25,
} = {}) {
  const errors = [];
  const warnings = [];
  const failedChecks = [];

  if (!report || typeof report !== 'object' || Array.isArray(report)) {
    return {
      ok: false,
      status: '',
      failedChecks: [],
      errors: ['music-skill report.json is missing or not a JSON object.'],
      warnings: [],
      metrics: null,
    };
  }

  const status = String(report.status || '');
  if (/(fail|error)/i.test(status)) {
    errors.push(`music-skill reported failure status: "${status}".`);
  }

  const checks = report.checks;
  if (!checks || typeof checks !== 'object' || Array.isArray(checks) || Object.keys(checks).length === 0) {
    errors.push('report.json is missing its "checks" map.');
  } else {
    for (const [name, passed] of Object.entries(checks)) {
      if (passed === false) failedChecks.push(name);
    }
    if (failedChecks.length) {
      errors.push(`music-skill failed check(s): ${failedChecks.join(', ')}.`);
    }
  }

  const master = report.master && typeof report.master === 'object' ? report.master : null;
  const integratedLufs = master ? Number(master.integrated_lufs) : NaN;
  const truePeakDbtp = master ? Number(master.true_peak_dbtp) : NaN;
  const lraLu = master && master.lra_lu !== undefined ? Number(master.lra_lu) : null;
  const durationSeconds = master && master.seconds !== undefined ? Number(master.seconds) : null;
  const clippedSamples = master && master.clipped_samples !== undefined ? Number(master.clipped_samples) : 0;

  if (!master) {
    errors.push('report.json is missing "master" loudness and peak measurements.');
  } else {
    if (!Number.isFinite(integratedLufs)) {
      errors.push('report.json master.integrated_lufs is missing or non-numeric.');
    } else if (Math.abs(integratedLufs - targetLufs) > lufsTolerance) {
      errors.push(`Master loudness ${integratedLufs.toFixed(2)} LUFS is outside target ${targetLufs} +/- ${lufsTolerance} LUFS.`);
    }

    if (!Number.isFinite(truePeakDbtp)) {
      errors.push('report.json master.true_peak_dbtp is missing or non-numeric.');
    } else if (truePeakDbtp > maxTruePeakDbtp + 1e-6) {
      errors.push(`Master true peak ${truePeakDbtp.toFixed(2)} dBTP exceeds ceiling ${maxTruePeakDbtp.toFixed(2)} dBTP.`);
    }

    if (Number.isFinite(clippedSamples) && clippedSamples > 0) {
      errors.push(`Master has ${clippedSamples} clipped sample(s).`);
    }

    if (expectedDurationSeconds !== null && expectedDurationSeconds !== undefined) {
      const want = Number(expectedDurationSeconds);
      if (!Number.isFinite(durationSeconds)) {
        warnings.push('report.json master.seconds was missing; duration parity not checked.');
      } else if (Math.abs(durationSeconds - want) > durationToleranceSeconds) {
        errors.push(`Master duration ${durationSeconds.toFixed(2)} s differs from expected ${want.toFixed(2)} s by more than ${durationToleranceSeconds} s.`);
      }
    }
  }

  const mp3 = report.mp3 && typeof report.mp3 === 'object' ? report.mp3 : null;
  const mp3Lufs = mp3 && mp3.mp3_lufs !== undefined ? Number(mp3.mp3_lufs) : null;
  const mp3TruePeakDbtp = mp3 && mp3.mp3_true_peak_dbtp !== undefined ? Number(mp3.mp3_true_peak_dbtp) : null;
  if (mp3) {
    if (mp3.over_full_scale === true) {
      errors.push('Preview MP3 exceeds full scale (mp3.over_full_scale is true).');
    }
    if (mp3.matches === false) {
      warnings.push('Preview MP3 loudness did not match master loudness within music-skill tolerance.');
    }
  }

  return {
    ok: errors.length === 0,
    status,
    failedChecks,
    errors,
    warnings,
    metrics: {
      integratedLufs: Number.isFinite(integratedLufs) ? integratedLufs : null,
      truePeakDbtp: Number.isFinite(truePeakDbtp) ? truePeakDbtp : null,
      lraLu: Number.isFinite(lraLu) ? lraLu : null,
      durationSeconds: Number.isFinite(durationSeconds) ? durationSeconds : null,
      clippedSamples: Number.isFinite(clippedSamples) ? clippedSamples : null,
      mp3Lufs: Number.isFinite(mp3Lufs) ? mp3Lufs : null,
      mp3TruePeakDbtp: Number.isFinite(mp3TruePeakDbtp) ? mp3TruePeakDbtp : null,
    },
  };
}
