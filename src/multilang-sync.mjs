// Phase 1: Multi-Language Audio Track Sync Engine, Alignment Evaluator, Pure Export Builders & Verifier.
// Pure ESM module (zero dependencies, zero filesystem I/O, zero hardcoded paths) shared by Electron main,
// Cut Editor UI (LanguagesPanel), and MCP agent-plugin tools.

export const MULTILANG_DEFAULTS = Object.freeze({
  minGapSec: 0.25,
  minGapToleranceSec: 0.01,
  windowLeadMarginSec: 0.15,
  outroHoldSec: 3.2,
  maxAtempo: 1.15,
  minWindowSec: 0.5,
  srtTailPadSec: 0.2,
  targetLufs: -14.0,
  lufsTolerance: 0.5,
  maxTruePeakDb: -1.0,
  durationToleranceSec: 0.03,
  musicGainDb: -7,
  fadeOutSec: 0.5,
  ducking: Object.freeze({
    threshold: 0.03,
    ratio: 6,
    attack: 40,
    release: 450,
  }),
  alignMeanOk: 55.0,
  alignMinOk: 18.0,
  ctcMatchOk: 52.0,
  shortWordWordMatchOk: 70.0,
  shortWordCtcMatchOk: 75.0,
  mayaMaxSeats: 4,
  mayaCapacity: 1024,
  seeds: Object.freeze([1234, 7, 42]),
  retrySeeds: Object.freeze([99, 2024, 314]),
  sampleRate: 48000,
  defaultPace: 'slow',
});

export const SUPPORTED_LANGUAGES = Object.freeze({
  te: Object.freeze({
    code: 'te',
    name: 'Telugu',
    nativeName: 'తెలుగు',
    actors: Object.freeze({ f: 'Charvi', m: 'Sreekar' }),
    alignerRepo: 'anuragshas/wav2vec2-large-xlsr-53-telugu',
    alignerCacheDir: 'models--anuragshas--wav2vec2-large-xlsr-53-telugu',
  }),
  hi: Object.freeze({
    code: 'hi',
    name: 'Hindi',
    nativeName: 'हिन्दी',
    actors: Object.freeze({ f: 'Nivedita', m: 'Nakul' }),
    alignerRepo: 'theainerd/Wav2Vec2-large-xlsr-hindi',
    alignerCacheDir: 'models--theainerd--Wav2Vec2-large-xlsr-hindi',
  }),
  ta: Object.freeze({
    code: 'ta',
    name: 'Tamil',
    nativeName: 'தமிழ்',
    actors: Object.freeze({ f: 'TamilFemale', m: 'TamilMale' }),
    alignerRepo: '',
    alignerCacheDir: '',
  }),
  kn: Object.freeze({
    code: 'kn',
    name: 'Kannada',
    nativeName: 'ಕನ್ನಡ',
    actors: Object.freeze({ f: 'KannadaFemale', m: 'KannadaMale' }),
    alignerRepo: '',
    alignerCacheDir: '',
  }),
  ml: Object.freeze({
    code: 'ml',
    name: 'Malayalam',
    nativeName: 'മലയാളം',
    actors: Object.freeze({ f: 'MalayalamFemale', m: 'MalayalamMale' }),
    alignerRepo: '',
    alignerCacheDir: '',
  }),
});

// Common 1-syllable / short function words whose acoustic boundary can score near 0 in Wav2Vec2 forced alignment
// when spoken naturally next to consonants (e.g. Hindi "है।" after "ऑक्टोपस").
const SHORT_FUNCTION_WORDS = Object.freeze({
  hi: new Set([
    'है', 'हैं', 'हो', 'था', 'थी', 'थे', 'वो', 'ये', 'वह', 'यह', 'एक', 'दो', 'आ', 'ना', 'न',
    'का', 'की', 'के', 'को', 'में', 'से', 'पर', 'ने', 'तो', 'भी', 'ही', 'जो', 'या', 'और', 'कि',
    'अब', 'तब', 'जब', 'सब', 'उस', 'इस', 'उन', 'इन', 'हम', 'तुम', 'वे', 'मैं', 'तू', 'पे', 'सा',
  ]),
  te: new Set([
    'ఆ', 'ఈ', 'ఓ', 'ఏ', 'ఒక', 'అని', 'కి', 'కు', 'లో', 'ని', 'ను', 'తో', 'పై', 'లే',
    'అది', 'ఇది', 'అలా', 'ఇలా', 'కూడా', 'మరి', 'కానీ', 'అయితే', 'వల్ల', 'కోసం',
  ]),
  en: new Set([
    'a', 'an', 'the', 'to', 'of', 'in', 'on', 'at', 'by', 'or', 'as', 'is', 'it', 'be', 'do', 'so', 'no', 'if', 'up', 'we', 'he', 'me',
  ]),
});

// Optional built-in digit formatting pairs for SRT captions (longest phrase applied first).
// Callers may extend or override via `digitMap`.
export const DEFAULT_DIGIT_MAPS = Object.freeze({
  te: Object.freeze([
    ['నూట తొమ్మిదేళ్ల', '109 ఏళ్ల'],
    ['మూడు వందల డెబ్భై తొమ్మిదో', '379వ'],
    ['ఐదు వేల మూడు వందల డెబ్భై మూడు', '5,373'],
    ['పదమూడు వేల ఐదు వందల అరవై', '13,560'],
    ['రెండు వేల ఐదు వందల', '2,500'],
    ['ఆరు వందల అరవై తొమ్మిది', '669'],
    ['మూడు వందల డెబ్భై ఎనిమిది', '378'],
    ['ఎనిమిది వందల యాభై మిలియన్', '850 మిలియన్'],
    ['రెండు వందల యాభై', '250'],
    ['నూట యాభై ఐదు', '155'],
    ['నూట నలభై మూడు', '143'],
    ['పంతొమ్మిది వందల ముప్పై ఎనిమిది', '1938'],
    ['పంతొమ్మిది వందల ముప్పై తొమ్మిది', '1939'],
    ['పంతొమ్మిది వందల పద్నాలుగు', '1914'],
    ['పంతొమ్మిది వందల పదిహేను', '1915'],
    ['పంతొమ్మిది వందల ఇరవై ఐదు', '1925'],
    ['పంతొమ్మిది వందల నలభై రెండు', '1942'],
    ['పంతొమ్మిది వందల డెబ్భై ఒకటి', '1971'],
    ['పంతొమ్మిది వందల డెబ్భై ఏడు', '1977'],
    ['పంతొమ్మిది వందల డెబ్భై', '1970'],
    ['పంతొమ్మిది వందల ఎనభై', '1980'],
    ['పంతొమ్మిది వందల తొంభై ఐదు', '1995'],
    ['పంతొమ్మిది వందల తొంభై', '1990'],
    ['పంతొమ్మిది వందల యాభై', '1950'],
    ['రెండు వేల ఇరవై రెండు', '2022'],
    ['రెండు వేల ఇరవై', '2020'],
    ['రెండు వేల పదకొండు', '2011'],
    ['రెండు వేల తొమ్మిది', '2009'],
    ['రెండు వేల ఏడు', '2007'],
    ['అపోలో పదమూడు', 'అపోలో 13'],
    ['నైన్ ఇలెవన్', '9/11'],
    ['ఇరవై ఎనిమిది', '28'],
    ['ముప్పై ఎనిమిది', '38'],
  ]),
  hi: Object.freeze([
    ['फ़ाइव थाउज़ेंड थ्री हंड्रेड सेवेंटी थ्री', '5,373'],
    ['थर्टीन थाउज़ेंड फ़ाइव हंड्रेड सिक्सटी', '13,560'],
    ['टू थाउज़ेंड फ़ाइव हंड्रेड', '2,500'],
    ['सिक्स हंड्रेड सिक्सटी नाइन', '669'],
    ['थ्री हंड्रेड सेवेंटी नाइन', '379'],
    ['थ्री हंड्रेड सेवेंटी एट', '378'],
    ['वन हंड्रेड फ़िफ़्टी फ़ाइव', '155'],
    ['वन हंड्रेड फ़ोर्टी थ्री', '143'],
    ['एट हंड्रेड फ़िफ़्टी मिलियन', '850 मिलियन'],
    ['नाइनटीन थर्टी एट', '1938'],
    ['नाइनटीन थर्टी नाइन', '1939'],
    ['नाइनटीन फ़ोर्टीन', '1914'],
    ['नाइनटीन फ़िफ़्टीन', '1915'],
    ['नाइनटीन ट्वेंटी फ़ाइव', '1925'],
    ['नाइनटीन फ़ोर्टी टू', '1942'],
    ['नाइनटीन सेवेंटी वन', '1971'],
    ['नाइनटीन सेवेंटी सेवन', '1977'],
    ['नाइनटीन सेवेंटी', '1970'],
    ['नाइनटीन एटी', '1980'],
    ['नाइनटीन नाइंटी फ़ाइव', '1995'],
    ['नाइनटीन नाइंटी', '1990'],
    ['टू थाउज़ेंड ट्वेंटी टू', '2022'],
    ['टू थाउज़ेंड ट्वेंटी', '2020'],
    ['टू थाउज़ेंड इलेवन', '2011'],
    ['टू थाउज़ेंड नाइन', '2009'],
    ['टू थाउज़ेंड सेवन', '2007'],
    ['अपोलो थर्टीन', 'अपोलो 13'],
    ['नाइन इलेवन', '9/11'],
    ['एक सौ नौ', '109'],
    ['ढाई सौ', '250'],
    ['अट्ठाईस', '28'],
    ['अड़तीस', '38'],
    ['उन्नीस सौ पचास', '1950'],
    ['उन्नीस सौ उनतालीस', '1939'],
  ]),
});

const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const round4 = (n) => Math.round((Number(n) || 0) * 10000) / 10000;
const cleanSpaces = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();
const formatLineId = (index) => `s${String(index + 1).padStart(2, '0')}`;

export const LANG_CODE_RE = /^[a-z]{2,8}(?:-[a-z0-9]{2,8})*$/;

/** Validate and normalize a BCP-47 language code, blocking path-traversal or unsafe filename characters. */
export function assertValidLanguageCode(lang) {
  const code = String(lang ?? '').trim().toLowerCase();
  if (!code || !LANG_CODE_RE.test(code)) {
    throw new Error(`Invalid language code "${String(lang ?? '')}". Use a lowercase language code such as "te", "hi", or "en-us".`);
  }
  return code;
}

/** Resolve language metadata (extensible to any Maya 2 supported language code). */
export function resolveLanguageMeta(lang, customLanguages = {}) {
  const code = assertValidLanguageCode(lang);
  const custom = customLanguages?.[code];
  const preset = SUPPORTED_LANGUAGES[code];
  if (custom || preset) {
    return {
      code,
      name: custom?.name || preset?.name || code.toUpperCase(),
      nativeName: custom?.nativeName || preset?.nativeName || custom?.name || preset?.name || code.toUpperCase(),
      actors: {
        ...(preset?.actors || {}),
        ...(custom?.actors || {}),
      },
      alignerRepo: custom?.alignerRepo ?? preset?.alignerRepo ?? '',
      alignerCacheDir: custom?.alignerCacheDir ?? preset?.alignerCacheDir ?? '',
    };
  }
  return {
    code,
    name: code.toUpperCase(),
    nativeName: code.toUpperCase(),
    actors: {},
    alignerRepo: '',
    alignerCacheDir: '',
  };
}

/**
 * Extract normalized English narration spans from:
 * - Short-style timings.json (`{ lines: [{ line, start, end, text, mood_clip }] }`)
 * - Studio narration-timings.mjs (`{ version: 1, segments: [{ index, start, end, duration, text, mood }] }`)
 * - Studio Cut JSON (`{ lanes: [{ id, kind, items: [{ id, start, length, text }] }] }`)
 * - Plain array of spans (`[{ line?, start, end|duration|length, text }]`)
 */
export function extractEnglishSpans(source, { laneId = '' } = {}) {
  let raw = source;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      throw new Error('Could not parse English timings JSON.');
    }
  }
  if (!raw || typeof raw !== 'object') {
    throw new Error('English timings source must be a timings.json object, a Studio Cut object, or a span array.');
  }

  let items = null;
  let sourceKind = 'array';
  let totalDuration = null;
  let slug = '';

  if (Array.isArray(raw)) {
    items = raw;
    sourceKind = 'array';
  } else if (Array.isArray(raw.lines)) {
    items = raw.lines;
    sourceKind = 'timings-lines';
    if (Number.isFinite(Number(raw.duration_s))) totalDuration = Number(raw.duration_s);
    slug = String(raw.short || raw.slug || '').trim();
  } else if (Array.isArray(raw.segments)) {
    items = raw.segments;
    sourceKind = 'narration-segments';
    if (Number.isFinite(Number(raw.totalSeconds))) totalDuration = Number(raw.totalSeconds);
    slug = String(raw.slug || '').trim();
  } else if (Array.isArray(raw.lanes)) {
    sourceKind = 'cut-lanes';
    const lanes = raw.lanes.filter((l) => l && Array.isArray(l.items));
    const wantedLane = laneId
      ? lanes.find((l) => l.id === laneId)
      : (
        lanes.find((l) => l.id === 'dialogue' && l.items.length > 0)
        || lanes.find((l) => l.id === 'narration' && l.items.length > 0)
        || lanes.find((l) => l.kind === 'sound' && /dialog|narrat|voice/i.test(`${l.id || ''} ${l.name || ''}`) && l.items.length > 0)
        || lanes.find((l) => l.kind === 'caption' && l.items.length > 0)
      );
    if (!wantedLane || !wantedLane.items.length) {
      throw new Error(
        laneId
          ? `Studio Cut lane "${laneId}" has no narration items to sync against.`
          : 'Studio Cut has no dialogue, narration, or caption spans to sync against.',
      );
    }
    items = [...wantedLane.items].sort((a, b) => (Number(a.start) || 0) - (Number(b.start) || 0));
    const cutMaxEnd = Math.max(
      0,
      ...lanes.flatMap((l) => l.items.map((it) => (Number(it.start) || 0) + (Number(it.length) || 0))),
    );
    if (cutMaxEnd > 0) totalDuration = round3(cutMaxEnd);
    slug = String(raw.name || '').trim();
  } else {
    throw new Error('Unsupported English timings format: expected lines[], segments[], lanes[], or an array.');
  }

  if (!items.length) {
    throw new Error('English timings contain zero lines.');
  }

  const spans = items.map((entry, index) => {
    if (!entry || typeof entry !== 'object') {
      throw new Error(`English span at index ${index} must be an object.`);
    }
    const start = Number(entry.start);
    if (!Number.isFinite(start) || start < 0) {
      throw new Error(`English span ${index + 1} has an invalid start time (${entry.start}).`);
    }
    const explicitEnd = Number(entry.end);
    const explicitDur = Number(entry.duration ?? entry.length ?? entry.dur);
    let end;
    if (Number.isFinite(explicitEnd) && explicitEnd >= start) {
      end = explicitEnd;
    } else if (Number.isFinite(explicitDur) && explicitDur >= 0) {
      end = start + explicitDur;
    } else {
      throw new Error(`English span ${index + 1} needs a valid end time or duration.`);
    }
    const line = String(entry.line || entry.id || formatLineId(index)).trim() || formatLineId(index);
    const text = cleanSpaces(entry.text || '');
    const mood = String(entry.mood_clip || entry.mood || 'calm').trim().toLowerCase() === 'tense' ? 'tense' : 'calm';
    return {
      index,
      line,
      start: round3(start),
      end: round3(end),
      duration: round3(Math.max(0, end - start)),
      text,
      mood,
    };
  });

  const lastEnd = spans[spans.length - 1].end;
  return {
    sourceKind,
    slug,
    totalDuration: totalDuration !== null ? round3(Math.max(totalDuration, lastEnd)) : round3(lastEnd),
    spans,
  };
}

/**
 * Parse and validate translated lines 1:1 against English spans.
 * Throws a clear Error on line-count mismatch so translated audio can never drift out of sync with visual beats.
 */
export function normalizeTranslatedLines(translated, enSpans, { lang = '' } = {}) {
  const spans = Array.isArray(enSpans) ? enSpans : extractEnglishSpans(enSpans).spans;
  let rawList;

  if (typeof translated === 'string') {
    rawList = translated
      .replace(/\r/g, '')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#') && !line.startsWith('=='));
  } else if (Array.isArray(translated)) {
    rawList = translated;
  } else if (translated && typeof translated === 'object' && Array.isArray(translated.lines)) {
    rawList = translated.lines;
  } else {
    throw new Error(`Translated lines${lang ? ` for "${lang}"` : ''} must be an array, { lines: [...] }, or newline text.`);
  }

  if (rawList.length !== spans.length) {
    const langTag = lang ? ` for language "${lang}"` : '';
    throw new Error(
      `Line count mismatch${langTag}: expected ${spans.length} line${spans.length === 1 ? '' : 's'} to match English timings, but received ${rawList.length}.`,
    );
  }

  return rawList.map((entry, index) => {
    const en = spans[index];
    if (typeof entry === 'string') {
      let body = entry.trim();
      let mood = en.mood;
      // Optional jobs.txt row syntax: "c | display text || spoken text"
      const pipeIdx = body.indexOf('|');
      if (pipeIdx > 0 && pipeIdx <= 4 && /^[ct][*\-+\s]*$/i.test(body.slice(0, pipeIdx).trim())) {
        const flag = body.slice(0, pipeIdx).trim().toLowerCase();
        mood = flag.startsWith('t') ? 'tense' : 'calm';
        body = body.slice(pipeIdx + 1).trim();
      }
      const [mainPart] = body.split('##');
      const [displayRaw, sayRaw] = mainPart.split('||');
      const text = cleanSpaces(displayRaw);
      const say = cleanSpaces(sayRaw ?? displayRaw);
      if (!text) {
        throw new Error(`Translated line ${index + 1} (${en.line})${lang ? ` for "${lang}"` : ''} is empty.`);
      }
      return {
        index,
        line: en.line,
        text,
        say: say || text,
        mood,
        duration: null,
        audioPath: '',
      };
    }

    if (!entry || typeof entry !== 'object') {
      throw new Error(`Translated line ${index + 1} (${en.line}) must be a string or object.`);
    }
    const text = cleanSpaces(entry.text ?? entry.caption ?? entry.say ?? '');
    const say = cleanSpaces(entry.say ?? entry.said_as ?? entry.spoken ?? text);
    if (!text && !say) {
      throw new Error(`Translated line ${index + 1} (${en.line})${lang ? ` for "${lang}"` : ''} is empty.`);
    }
    const rawDur = entry.duration ?? entry.durationSec ?? entry.dur ?? entry.length;
    let duration = Number.isFinite(Number(rawDur)) && Number(rawDur) > 0 ? Number(rawDur) : null;
    if (duration === null && Number.isFinite(Number(entry.start)) && Number.isFinite(Number(entry.end))) {
      const spanDur = Number(entry.end) - Number(entry.start);
      if (spanDur > 0) duration = spanDur;
    }
    const moodRaw = String(entry.mood || entry.mood_clip || en.mood || 'calm').trim().toLowerCase();
    return {
      index,
      line: String(entry.line || entry.id || en.line).trim() || en.line,
      text: text || say,
      say: say || text,
      mood: moodRaw === 'tense' ? 'tense' : 'calm',
      duration,
      audioPath: String(entry.audioPath || entry.wav || entry.file || '').trim(),
      ...(entry.word_match !== undefined ? { word_match: entry.word_match } : {}),
      ...(entry.ctc_match !== undefined ? { ctc_match: entry.ctc_match } : {}),
      ...(entry.min_word !== undefined ? { min_word: entry.min_word } : {}),
      ...(Array.isArray(entry.words) ? { words: entry.words } : {}),
    };
  });
}

/**
 * Sync translated lines 1:1 against English timings.json or Studio Cut spans.
 * Enforces:
 * - Strict 1:1 line-count match
 * - Window fit with speed-up clamped to `atempo <= 1.15`
 * - Hard non-overlap rule: `start = max(start, prev_end + 0.25)` for all `i > 0`
 */
export function syncMultilangLines({
  english,
  translated,
  videoDuration = null,
  lang = '',
  laneId = '',
  options = {},
} = {}) {
  const minGapSec = Number.isFinite(Number(options.minGapSec)) ? Math.max(0, Number(options.minGapSec)) : MULTILANG_DEFAULTS.minGapSec;
  const windowLeadMarginSec = Number.isFinite(Number(options.windowLeadMarginSec))
    ? Math.max(0, Number(options.windowLeadMarginSec))
    : MULTILANG_DEFAULTS.windowLeadMarginSec;
  const outroHoldSec = Number.isFinite(Number(options.outroHoldSec))
    ? Math.max(0, Number(options.outroHoldSec))
    : MULTILANG_DEFAULTS.outroHoldSec;
  const maxAtempo = Number.isFinite(Number(options.maxAtempo))
    ? Math.max(1.0, Number(options.maxAtempo))
    : MULTILANG_DEFAULTS.maxAtempo;
  const minWindowSec = Number.isFinite(Number(options.minWindowSec))
    ? Math.max(0.1, Number(options.minWindowSec))
    : MULTILANG_DEFAULTS.minWindowSec;

  const extracted = extractEnglishSpans(english, { laneId });
  const enSpans = extracted.spans;
  const trLines = normalizeTranslatedLines(translated, enSpans, { lang });

  const lastEnEnd = enSpans[enSpans.length - 1].end;
  const explicitVideoDur = Number(videoDuration);
  const videoDur = Number.isFinite(explicitVideoDur) && explicitVideoDur > 0
    ? round3(explicitVideoDur)
    : round3(Math.max(extracted.totalDuration, lastEnEnd + outroHoldSec));

  const synced = [];
  let prevEnd = 0;

  for (let i = 0; i < enSpans.length; i += 1) {
    const e = enSpans[i];
    const l = trLines[i];
    const isLast = i === enSpans.length - 1;
    let winEnd;
    if (!isLast) {
      winEnd = enSpans[i + 1].start - windowLeadMarginSec;
    } else {
      const outroWindow = videoDur - outroHoldSec;
      winEnd = outroWindow > e.start + minWindowSec ? outroWindow : Math.max(e.end, videoDur - 0.2);
    }

    const rawDuration = l.duration !== null && l.duration > 0 ? l.duration : Math.max(0.1, e.duration);
    const windowBudget = winEnd - e.start;
    let atempo = 1.0;
    if (rawDuration > windowBudget) {
      atempo = Math.min(maxAtempo, Math.max(1.0, rawDuration / Math.max(minWindowSec, windowBudget)));
    }
    const effectiveDuration = rawDuration / atempo;

    let start = e.start;
    if (start + effectiveDuration > winEnd) {
      const shiftedStart = winEnd - effectiveDuration;
      start = i > 0 ? Math.max(prevEnd + minGapSec, shiftedStart) : Math.max(0, shiftedStart);
    }
    // Hard non-overlap guarantee: line i > 0 may NEVER start before prev_end + minGapSec (0.25 s).
    if (i > 0) {
      start = Math.max(start, prevEnd + minGapSec);
    }
    start = Math.max(0, start);

    const gapFromPrev = i > 0 ? round3(start - prevEnd) : null;
    const end = start + effectiveDuration;
    prevEnd = end;

    synced.push({
      index: i,
      line: l.line,
      en_start: round3(e.start),
      en_end: round3(e.end),
      win_end: round3(winEnd),
      start: round3(start),
      end: round3(end),
      raw_duration: round3(rawDuration),
      duration: round3(effectiveDuration),
      atempo: round4(atempo),
      shifted: Math.abs(start - e.start) > 0.05,
      gap_from_prev: gapFromPrev,
      text: l.text,
      say: l.say,
      mood: l.mood,
      ...(l.audioPath ? { audioPath: l.audioPath } : {}),
    });
  }

  const maxAtempoSeen = synced.reduce((m, r) => Math.max(m, r.atempo), 1.0);
  const shiftedLines = synced.filter((r) => r.shifted).length;
  const maxEnd = synced.length ? synced[synced.length - 1].end : 0;

  return {
    lang: String(lang || '').trim().toLowerCase(),
    slug: extracted.slug,
    sourceKind: extracted.sourceKind,
    videoDuration: videoDur,
    lineCount: synced.length,
    maxAtempo: round4(maxAtempoSeen),
    shiftedLines,
    maxEnd: round3(maxEnd),
    overflowsVideo: maxEnd > videoDur + 0.01,
    lines: synced,
  };
}

/** Compute English caption windows per line id (`{ s01: seconds, ... }`) for take-duration selection. */
export function computeEnglishWindows(english, { videoDuration = null, windowLeadMarginSec = MULTILANG_DEFAULTS.windowLeadMarginSec, outroHoldSec = MULTILANG_DEFAULTS.outroHoldSec } = {}) {
  const { spans, totalDuration } = extractEnglishSpans(english);
  const lastEnd = spans[spans.length - 1].end;
  const dur = Number.isFinite(Number(videoDuration)) && Number(videoDuration) > 0
    ? Number(videoDuration)
    : Math.max(totalDuration, lastEnd + outroHoldSec);
  const windows = {};
  for (let i = 0; i < spans.length; i += 1) {
    const cur = spans[i];
    const winEnd = i + 1 < spans.length
      ? spans[i + 1].start - windowLeadMarginSec
      : Math.max(cur.end + 0.5, dur - outroHoldSec);
    windows[cur.line] = round3(Math.max(0.8, winEnd - cur.start));
  }
  return windows;
}

/**
 * Strip punctuation/danda and determine whether a token is a 1-syllable / short function word
 * (the known Wav2Vec2 forced-alignment false-positive class documented in Test 28 Nov).
 */
export function isShortFunctionWord(word, lang = '') {
  const cleaned = String(word ?? '')
    .replace(/[\p{P}\p{S}\s\u0964\u0965]/gu, '')
    .trim()
    .toLowerCase();
  if (!cleaned) return true;
  const code = String(lang || '').trim().toLowerCase();
  if (code && SHORT_FUNCTION_WORDS[code]?.has(cleaned)) return true;
  for (const set of Object.values(SHORT_FUNCTION_WORDS)) {
    if (set.has(cleaned)) return true;
  }
  // Heuristic for Indic/Latin 1-syllable particles: count base letters (excluding combining marks/matras/virama).
  const baseLetters = cleaned.replace(/[\p{M}\u200c\u200d]/gu, '');
  const hasVirama = /[\u094d\u0c4d\u0bcd\u0ccd\u0d4d]/u.test(cleaned);
  return !hasVirama && [...baseLetters].length <= 2;
}

function normalizeWordScores(words) {
  if (!Array.isArray(words)) return [];
  return words
    .map((entry) => {
      if (Array.isArray(entry)) {
        const [word, start, end, rawScore] = entry;
        const scoreNum = Number(rawScore);
        const pct = Number.isFinite(scoreNum) ? (scoreNum <= 1.0 ? scoreNum * 100 : scoreNum) : 0;
        return { word: String(word ?? ''), start: Number(start) || 0, end: Number(end) || 0, scorePct: round1(pct) };
      }
      if (entry && typeof entry === 'object') {
        const rawScore = entry.scorePct ?? entry.score ?? entry.prob ?? entry.confidence ?? 0;
        const scoreNum = Number(rawScore);
        const pct = Number.isFinite(scoreNum) ? (scoreNum <= 1.0 ? scoreNum * 100 : scoreNum) : 0;
        return {
          word: String(entry.word ?? ''),
          start: Number(entry.start) || 0,
          end: Number(entry.end) || 0,
          scorePct: round1(pct),
        };
      }
      return null;
    })
    .filter((w) => w && w.word);
}

/**
 * Evaluate a Wav2Vec2 forced-alignment + greedy CTC take score.
 * Avoids false-positive retry loops on 1-syllable function words (e.g. Hindi "है।", "वो", Telugu "ఒక")
 * when `word_match >= 70` and `ctc_match >= 75`.
 */
export function evaluateLineAlignment(take = {}, options = {}) {
  const alignMeanOk = Number.isFinite(Number(options.alignMeanOk)) ? Number(options.alignMeanOk) : MULTILANG_DEFAULTS.alignMeanOk;
  const alignMinOk = Number.isFinite(Number(options.alignMinOk)) ? Number(options.alignMinOk) : MULTILANG_DEFAULTS.alignMinOk;
  const ctcMatchOk = Number.isFinite(Number(options.ctcMatchOk)) ? Number(options.ctcMatchOk) : MULTILANG_DEFAULTS.ctcMatchOk;
  const shortWordWordMatchOk = Number.isFinite(Number(options.shortWordWordMatchOk))
    ? Number(options.shortWordWordMatchOk)
    : MULTILANG_DEFAULTS.shortWordWordMatchOk;
  const shortWordCtcMatchOk = Number.isFinite(Number(options.shortWordCtcMatchOk))
    ? Number(options.shortWordCtcMatchOk)
    : MULTILANG_DEFAULTS.shortWordCtcMatchOk;

  const lang = String(take.lang || options.lang || '').trim().toLowerCase();
  const wordList = normalizeWordScores(take.words);

  const rawWordMatch = take.word_match ?? take.match ?? take.align_mean;
  const wordMatch = Number.isFinite(Number(rawWordMatch))
    ? Number(rawWordMatch)
    : (wordList.length ? wordList.reduce((s, w) => s + w.scorePct, 0) / wordList.length : 0);

  const rawCtcMatch = take.ctc_match ?? take.ctcMatch;
  const ctcMatch = Number.isFinite(Number(rawCtcMatch)) ? Number(rawCtcMatch) : wordMatch;

  const rawMinWord = take.min_word ?? take.align_min ?? take.minWord;
  const minWord = Number.isFinite(Number(rawMinWord))
    ? Number(rawMinWord)
    : (wordList.length ? Math.min(...wordList.map((w) => w.scorePct)) : 100);

  const hybridScore = Number.isFinite(Number(take.score))
    ? Number(take.score)
    : round1(0.65 * wordMatch + 0.35 * ctcMatch);

  const meanOk = wordMatch >= alignMeanOk;
  const ctcOk = ctcMatch >= ctcMatchOk;
  const minOk = minWord >= alignMinOk;

  if (meanOk && ctcOk && minOk) {
    return {
      pass: true,
      retryRecommended: false,
      minWordExcused: false,
      reason: 'passed',
      wordMatch: round1(wordMatch),
      ctcMatch: round1(ctcMatch),
      minWord: round1(minWord),
      hybridScore: round1(hybridScore),
      excusedWords: [],
      weakContentWords: [],
    };
  }

  // False-positive guard: high overall alignment (>= 70%) + clean CTC decode (>= 75%),
  // failing ONLY on min_word due to 1-syllable / short function words.
  if (meanOk && ctcOk && !minOk && wordMatch >= shortWordWordMatchOk && ctcMatch >= shortWordCtcMatchOk) {
    const lowWords = wordList.filter((w) => w.scorePct < alignMinOk);
    if (lowWords.length === 0) {
      // Summary-only payload without per-word breakdown: accept under the >=70 / >=75 guard.
      return {
        pass: true,
        retryRecommended: false,
        minWordExcused: true,
        reason: 'passed_short_function_word_guard',
        wordMatch: round1(wordMatch),
        ctcMatch: round1(ctcMatch),
        minWord: round1(minWord),
        hybridScore: round1(hybridScore),
        excusedWords: [],
        weakContentWords: [],
      };
    }

    const weakContentWords = lowWords.filter((w) => !isShortFunctionWord(w.word, lang)).map((w) => w.word);
    if (weakContentWords.length === 0) {
      return {
        pass: true,
        retryRecommended: false,
        minWordExcused: true,
        reason: 'passed_short_function_word_guard',
        wordMatch: round1(wordMatch),
        ctcMatch: round1(ctcMatch),
        minWord: round1(minWord),
        hybridScore: round1(hybridScore),
        excusedWords: lowWords.map((w) => w.word),
        weakContentWords: [],
      };
    }

    return {
      pass: false,
      retryRecommended: true,
      minWordExcused: false,
      reason: 'weak_content_word',
      wordMatch: round1(wordMatch),
      ctcMatch: round1(ctcMatch),
      minWord: round1(minWord),
      hybridScore: round1(hybridScore),
      excusedWords: lowWords.filter((w) => isShortFunctionWord(w.word, lang)).map((w) => w.word),
      weakContentWords,
    };
  }

  const reasons = [];
  if (!meanOk) reasons.push(`word_match ${round1(wordMatch)}% < ${alignMeanOk}%`);
  if (!ctcOk) reasons.push(`ctc_match ${round1(ctcMatch)}% < ${ctcMatchOk}%`);
  if (!minOk) reasons.push(`min_word ${round1(minWord)}% < ${alignMinOk}%`);

  const lowWords = wordList.filter((w) => w.scorePct < alignMinOk);
  return {
    pass: false,
    retryRecommended: true,
    minWordExcused: false,
    reason: reasons.join('; '),
    wordMatch: round1(wordMatch),
    ctcMatch: round1(ctcMatch),
    minWord: round1(minWord),
    hybridScore: round1(hybridScore),
    excusedWords: [],
    weakContentWords: lowWords.filter((w) => !isShortFunctionWord(w.word, lang)).map((w) => w.word),
  };
}

/**
 * Pick the best take among candidate seeds for a single line.
 * Uses `evaluateLineAlignment` (with the 1-syllable function-word guard), keeps near-top takes within 4 points,
 * and prefers takes fitting `enWindowSec * 1.06` with highest speaker similarity (`sim`).
 */
export function pickBestTake(candidates, { enWindowSec = null, lang = '', options = {} } = {}) {
  const list = Array.isArray(candidates) ? candidates : [];
  if (!list.length) return null;

  const scored = list.map((cand) => {
    const evalRes = evaluateLineAlignment({ ...cand, lang: cand.lang || lang }, options);
    return {
      candidate: cand,
      eval: evalRes,
      score: evalRes.hybridScore,
      sim: Number(cand.sim ?? cand.similarity ?? 0) || 0,
      dur: Number(cand.dur ?? cand.duration ?? 0) || 0,
    };
  });

  const passing = scored.filter((x) => x.eval.pass);
  const pool = passing.length ? passing : scored;
  const topScore = Math.max(...pool.map((x) => x.score));
  const nearTop = pool.filter((x) => x.score >= topScore - 4.0);

  if (Number.isFinite(Number(enWindowSec)) && Number(enWindowSec) > 0) {
    const cap = Number(enWindowSec) * 1.06;
    const fits = nearTop.filter((x) => x.dur > 0 && x.dur <= cap);
    if (fits.length) {
      fits.sort((a, b) => (b.sim - a.sim) || (b.score - a.score));
      return fits[0];
    }
    const withDur = nearTop.filter((x) => x.dur > 0);
    if (withDur.length) {
      withDur.sort((a, b) => (a.dur - b.dur) || (b.sim - a.sim));
      return withDur[0];
    }
  }

  nearTop.sort((a, b) => (b.score - a.score) || (b.sim - a.sim));
  return nearTop[0];
}

/** Apply optional digit formatting replacements (longest key first) so subtitles display digits cleanly. */
export function formatDigitsForSubtitles(text, lang = '', { digitMap = null, useDefaultDigitMap = true } = {}) {
  let out = String(text ?? '');
  const code = String(lang || '').trim().toLowerCase();
  const pairs = [];

  if (useDefaultDigitMap && code && DEFAULT_DIGIT_MAPS[code]) {
    pairs.push(...DEFAULT_DIGIT_MAPS[code]);
  }
  if (Array.isArray(digitMap)) {
    for (const pair of digitMap) {
      if (Array.isArray(pair) && pair.length >= 2 && pair[0]) {
        pairs.push([String(pair[0]), String(pair[1])]);
      }
    }
  } else if (digitMap && typeof digitMap === 'object') {
    for (const [from, to] of Object.entries(digitMap)) {
      if (from) pairs.push([String(from), String(to)]);
    }
  }

  if (!pairs.length) return out;
  pairs.sort((a, b) => b[0].length - a[0].length);
  for (const [from, to] of pairs) {
    out = out.split(from).join(to);
  }
  return out;
}

/** Format seconds into SRT timestamp `HH:MM:SS,mmm`. */
export function formatSrtTimestamp(seconds) {
  const safe = Math.max(0, Number(seconds) || 0);
  const ms = Math.round(safe * 1000);
  const hh = Math.floor(ms / 3600000);
  const mm = Math.floor(ms / 60000) % 60;
  const ss = Math.floor(ms / 1000) % 60;
  const rem = ms % 1000;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')},${String(rem).padStart(3, '0')}`;
}

/**
 * Pure SRT subtitle builder from synced language timing rows.
 * Applies optional digit formatting and prevents cue overlap when padding cue endings.
 */
export function buildSrt(timingLines, {
  lang = '',
  digitMap = null,
  useDefaultDigitMap = true,
  tailPadSec = MULTILANG_DEFAULTS.srtTailPadSec,
  clampToNext = true,
} = {}) {
  const rows = Array.isArray(timingLines) ? timingLines : [];
  if (!rows.length) return '';

  const pad = Number.isFinite(Number(tailPadSec)) ? Math.max(0, Number(tailPadSec)) : MULTILANG_DEFAULTS.srtTailPadSec;
  const cues = [];

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const start = Math.max(0, Number(row.start) || 0);
    let end = Math.max(start + 0.05, (Number(row.end) || start) + pad);
    if (clampToNext && i + 1 < rows.length) {
      const nextStart = Number(rows[i + 1].start);
      if (Number.isFinite(nextStart) && nextStart > start + 0.05) {
        end = Math.min(end, Math.max(start + 0.05, nextStart - 0.02));
      }
    }
    const text = formatDigitsForSubtitles(cleanSpaces(row.text || ''), lang, { digitMap, useDefaultDigitMap });
    cues.push(`${i + 1}\n${formatSrtTimestamp(start)} --> ${formatSrtTimestamp(end)}\n${text}\n`);
  }

  return cues.join('\n');
}

/**
 * Pure builder for `languages/LANGUAGES.md` covering any set of languages (`te`, `hi`, extensible).
 */
export function buildLanguagesMarkdown({
  slug = 'project',
  languages = [],
  includePreviewNote = true,
  customLanguages = {},
} = {}) {
  const list = Array.isArray(languages) ? languages : [];
  if (!list.length) {
    throw new Error('At least one language entry is required to build LANGUAGES.md.');
  }

  const resolved = list.map((entry) => {
    const meta = resolveLanguageMeta(entry.lang || entry.code, customLanguages);
    const title = cleanSpaces(entry.title || '');
    const description = String(entry.description || '').trim();
    const cta = cleanSpaces(entry.cta || '');
    const hashtags = cleanSpaces(entry.hashtags || '');
    return { meta, title, description, cta, hashtags };
  });

  const namesList = resolved.map((r) => r.meta.name).join(' and ');
  const wavList = resolved.map((r) => `\`${r.meta.code}.wav\` (${r.meta.name})`).join(', ');
  const previewList = resolved.map((r) => `\`preview-${r.meta.code}.mp4\``).join(', ');

  const lines = [
    `# ${slug}: ${namesList} (YouTube Studio > Content > this video > Languages)`,
    '',
    `Upload these in **Audio > Add** for each language: ${wavList}. Same length as the video.`,
  ];
  if (includePreviewNote) {
    lines.push(`Preview files (English pictures + that audio) are only for checking the sync: ${previewList}.`);
  }
  lines.push('Nothing posted yet.', '');

  for (const item of resolved) {
    lines.push(`## ${item.meta.name}`);
    lines.push(`**Title:** ${item.title || `${slug} (${item.meta.name})`}`);
    lines.push('**Description:**');
    if (item.description) lines.push(item.description);
    if (item.cta) lines.push(item.cta);
    if (item.hashtags) lines.push(item.hashtags);
    lines.push('');
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

/**
 * Pure builder for `POST-<lang>.md` (YouTube Studio > Languages upload checklist).
 */
export function buildPostMarkdown({
  slug = 'project',
  lang,
  langName = '',
  title = '',
  description = '',
  cta = '',
  hashtags = '',
  audioRelPath = '',
  previewRelPath = '',
  srtRelPath = '',
  customLanguages = {},
} = {}) {
  const meta = resolveLanguageMeta(lang, customLanguages);
  const displayName = cleanSpaces(langName || meta.name);
  const audioFile = audioRelPath || `languages/${meta.code}.wav`;
  const previewFile = previewRelPath || `languages/preview-${meta.code}.mp4`;
  const srtFile = srtRelPath || `languages/${meta.code}.srt`;

  const descParts = [String(description || '').trim(), cleanSpaces(cta), cleanSpaces(hashtags)].filter(Boolean);

  return [
    `# ${slug}: ${displayName} (YouTube Studio > Content > this video > Subtitles/Languages > Add language > ${displayName})`,
    '',
    'Upload the English video first (see POST.md). Then add this language and fill in:',
    '',
    '## Title',
    cleanSpaces(title) || `${slug} (${displayName})`,
    '',
    '## Description',
    descParts.join('\n') || '(add description)',
    '',
    '## Audio (Add)',
    `\`${audioFile}\` (same length as the video, already mixed with the music at -14 LUFS).`,
    `Check first if you like: \`${previewFile}\` = English pictures + this audio.`,
    '',
    '## Manual subtitles (Add)',
    `\`${srtFile}\` (${displayName} text, timed to the ${displayName} audio, one line per sentence).`,
    '',
    'Then press **Update**. Nothing has been posted yet.',
    '',
  ].join('\n');
}

/**
 * Pure builder for a Maya/VC jobs.txt block.
 * Always begins with a `#` header comment so `"\n== "` parsers never silently skip block 1.
 */
export function buildMayaJobsText({
  slug,
  voice = 'S12',
  pace = MULTILANG_DEFAULTS.defaultPace,
  lang = 'te',
  lines = [],
} = {}) {
  if (!slug) throw new Error('A slug is required to build jobs text.');
  const code = assertValidLanguageCode(lang);
  const rows = Array.isArray(lines) ? lines : [];
  if (!rows.length) throw new Error('At least one line is required to build jobs text.');
  const out = [`# Generated by AnythingO Studio (${slug})`, `== ${slug} | ${voice} | ${pace} | ${code}`];
  for (const row of rows) {
    const moodFlag = row.mood === 'tense' ? 't ' : 'c ';
    const text = cleanSpaces(row.text || row.say || '');
    const say = cleanSpaces(row.say || text);
    out.push(say !== text ? `${moodFlag} | ${text} || ${say}` : `${moodFlag} | ${text}`);
  }
  return `${out.join('\n')}\n`;
}

/**
 * Pure planner for Route-A (Maya 2 native reader -> Chatterbox VC -> GPU Wav2Vec2 aligner).
 */
export function buildRouteAPlan({
  lines = [],
  lang = 'te',
  gender = 'f',
  narratorRefWav = '',
  customLanguages = {},
  tenseActorRef = null,
  seeds = MULTILANG_DEFAULTS.seeds,
} = {}) {
  const meta = resolveLanguageMeta(lang, customLanguages);
  const g = String(gender || 'f').toLowerCase() === 'm' ? 'm' : 'f';
  const defaultActor = meta.actors?.[g] || meta.actors?.f || meta.actors?.m || '';
  const seedList = Array.isArray(seeds) && seeds.length ? seeds.map((s) => Number(s)) : [...MULTILANG_DEFAULTS.seeds];

  const items = [];
  const registerVoices = [];
  let registeredTense = false;

  for (let i = 0; i < lines.length; i += 1) {
    const row = lines[i];
    const lineId = row.line || formatLineId(i);
    let actorVoice = defaultActor;
    if (row.mood === 'tense' && tenseActorRef?.refAudio && tenseActorRef?.refText) {
      const vid = `${meta.code}_tense_${g}`;
      if (!registeredTense) {
        registerVoices.push({
          id: vid,
          refAudio: tenseActorRef.refAudio,
          refText: tenseActorRef.refText,
          lang: tenseActorRef.lang || 'en',
        });
        registeredTense = true;
      }
      actorVoice = vid;
    }
    for (const seed of seedList) {
      items.push({
        index: i,
        line: lineId,
        key: `${lineId}_${seed}`,
        say: cleanSpaces(row.say || row.text || ''),
        text: cleanSpaces(row.text || row.say || ''),
        lang: meta.code,
        actorVoice,
        seed,
        targetRefWav: narratorRefWav,
      });
    }
  }

  return {
    lang: meta.code,
    langName: meta.name,
    gender: g,
    defaultActor,
    narratorRefWav,
    registerVoices,
    seeds: seedList,
    items,
  };
}

/**
 * Pure FFmpeg filter_complex builder for Pass 0 pre-mix:
 * language narration + shared music master.wav (-7 dB + sidechain ducking 0.03 / 6:1 / 40 / 450)
 * padded & trimmed to exact `durationSec`.
 */
export function buildDuckedMixFilterComplex({
  durationSec,
  hasMusic = true,
  musicGainDb = MULTILANG_DEFAULTS.musicGainDb,
  ducking = MULTILANG_DEFAULTS.ducking,
  fadeOutSec = MULTILANG_DEFAULTS.fadeOutSec,
  sampleRate = MULTILANG_DEFAULTS.sampleRate,
} = {}) {
  const dur = round4(Math.max(0.1, Number(durationSec) || 0));
  const fadeDur = round4(Math.min(Math.max(0, Number(fadeOutSec) || 0), dur * 0.5));
  const fadeStart = round4(Math.max(0, dur - fadeDur));
  const fadeClause = fadeDur > 0 ? `,afade=t=out:st=${fadeStart}:d=${fadeDur}` : '';

  if (!hasMusic) {
    return `[0:a]aresample=${sampleRate},aformat=channel_layouts=stereo,apad,atrim=0:${dur},asetpts=PTS-STARTPTS${fadeClause},apad,atrim=0:${dur}[a]`;
  }

  const thr = Number(ducking?.threshold ?? MULTILANG_DEFAULTS.ducking.threshold);
  const ratio = Number(ducking?.ratio ?? MULTILANG_DEFAULTS.ducking.ratio);
  const attack = Number(ducking?.attack ?? MULTILANG_DEFAULTS.ducking.attack);
  const release = Number(ducking?.release ?? MULTILANG_DEFAULTS.ducking.release);
  const gain = Number.isFinite(Number(musicGainDb)) ? Number(musicGainDb) : MULTILANG_DEFAULTS.musicGainDb;

  return [
    `[0:a]aresample=${sampleRate},aformat=channel_layouts=stereo,apad,atrim=0:${dur},asetpts=PTS-STARTPTS,asplit=2[vo][key]`,
    `[1:a]aresample=${sampleRate},aformat=channel_layouts=stereo,volume=${gain}dB,apad,atrim=0:${dur},asetpts=PTS-STARTPTS[m0]`,
    `[m0][key]sidechaincompress=threshold=${thr}:ratio=${ratio}:attack=${attack}:release=${release}[md]`,
    `[vo][md]amix=inputs=2:duration=first:normalize=0${fadeClause},apad,atrim=0:${dur},asetpts=PTS-STARTPTS[a]`,
  ].join(';');
}

/** Two-pass loudnorm Pass 1 filter string (measurement only). */
export function buildLoudnormMeasureFilter({ targetLufs = MULTILANG_DEFAULTS.targetLufs, tp = -1.5, lra = 11 } = {}) {
  return `loudnorm=I=${targetLufs}:TP=${tp}:LRA=${lra}:print_format=json`;
}

/**
 * Two-pass loudnorm Pass 2 filter string (linear=true + oversampled true-peak limiter + exact duration pad/trim).
 * Eliminates the ~0.07 s single-pass loudnorm tail trim and guarantees exact video duration parity.
 */
export function buildLoudnormApplyFilter(measured, {
  durationSec,
  targetLufs = MULTILANG_DEFAULTS.targetLufs,
  tp = -1.5,
  lra = 11,
  limiterLinear = 0.80,
  sampleRate = MULTILANG_DEFAULTS.sampleRate,
} = {}) {
  const dur = round4(Math.max(0.1, Number(durationSec) || 0));
  const limit = round4(Math.min(0.95, Math.max(0.3, Number(limiterLinear) || 0.80)));
  const norm = measured
    ? `loudnorm=I=${targetLufs}:TP=${tp}:LRA=${lra}:measured_I=${measured.input_i}:measured_TP=${measured.input_tp}:measured_LRA=${measured.input_lra}:measured_thresh=${measured.input_thresh}:offset=${measured.target_offset}:linear=true:print_format=summary`
    : `loudnorm=I=${targetLufs}:TP=${tp}:LRA=${lra}`;
  return `${norm},aresample=192000,alimiter=limit=${limit}:level=disabled:attack=1:release=50,aresample=${sampleRate},apad,atrim=0:${dur},asetpts=PTS-STARTPTS`;
}

/**
 * Pure timing, non-overlap, atempo, duration parity, LUFS, true peak, and alignment verifier.
 */
export function verifyMultilangTrack({
  lang = '',
  timingLines = [],
  videoDuration = null,
  audioDuration = null,
  lufs = null,
  truePeak = null,
  alignmentLines = null,
  options = {},
} = {}) {
  const minGapSec = Number.isFinite(Number(options.minGapSec)) ? Number(options.minGapSec) : MULTILANG_DEFAULTS.minGapSec;
  const minGapToleranceSec = Number.isFinite(Number(options.minGapToleranceSec))
    ? Number(options.minGapToleranceSec)
    : MULTILANG_DEFAULTS.minGapToleranceSec;
  const maxAtempoLimit = Number.isFinite(Number(options.maxAtempo)) ? Number(options.maxAtempo) : MULTILANG_DEFAULTS.maxAtempo;
  const targetLufs = Number.isFinite(Number(options.targetLufs)) ? Number(options.targetLufs) : MULTILANG_DEFAULTS.targetLufs;
  const lufsTolerance = Number.isFinite(Number(options.lufsTolerance)) ? Number(options.lufsTolerance) : MULTILANG_DEFAULTS.lufsTolerance;
  const maxTruePeakDb = Number.isFinite(Number(options.maxTruePeakDb)) ? Number(options.maxTruePeakDb) : MULTILANG_DEFAULTS.maxTruePeakDb;
  const durationToleranceSec = Number.isFinite(Number(options.durationToleranceSec))
    ? Number(options.durationToleranceSec)
    : MULTILANG_DEFAULTS.durationToleranceSec;

  const rows = Array.isArray(timingLines) ? timingLines : [];
  const issues = [];
  const warnings = [];
  const overlaps = [];
  const tightGaps = [];
  let minGapSeen = null;
  let maxAtempoSeen = 1.0;

  if (!rows.length) {
    issues.push('No timing lines were provided.');
  }

  for (let i = 0; i < rows.length; i += 1) {
    const cur = rows[i];
    const start = Number(cur.start);
    const end = Number(cur.end);
    const atempo = Number(cur.atempo ?? 1.0);
    const lineId = cur.line || formatLineId(i);

    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
      issues.push(`Line ${lineId} has invalid timestamps (start=${cur.start}, end=${cur.end}).`);
      continue;
    }
    if (Number.isFinite(atempo) && atempo > maxAtempoSeen) {
      maxAtempoSeen = atempo;
    }
    if (Number.isFinite(atempo) && atempo > maxAtempoLimit + 0.001) {
      issues.push(`Line ${lineId} atempo ${round3(atempo)} exceeds max ${maxAtempoLimit}.`);
    }

    if (i > 0) {
      const prev = rows[i - 1];
      const prevEnd = Number(prev.end);
      if (Number.isFinite(prevEnd)) {
        const gap = round3(start - prevEnd);
        if (minGapSeen === null || gap < minGapSeen) minGapSeen = gap;
        if (gap < -0.001) {
          overlaps.push({ prevLine: prev.line || formatLineId(i - 1), line: lineId, prevEnd: round3(prevEnd), start: round3(start), overlapSec: round3(-gap) });
          issues.push(`Line ${lineId} overlaps previous line by ${round3(-gap)} s (start ${round3(start)} < prev_end ${round3(prevEnd)}).`);
        } else if (gap < minGapSec - minGapToleranceSec) {
          tightGaps.push({ prevLine: prev.line || formatLineId(i - 1), line: lineId, gapSec: gap });
          issues.push(`Line ${lineId} starts only ${gap} s after previous line (minimum required gap is ${minGapSec} s).`);
        }
      }
    }
  }

  const maxLineEnd = rows.length ? Math.max(...rows.map((r) => Number(r.end) || 0)) : 0;
  const hasVideoDur = Number.isFinite(Number(videoDuration)) && Number(videoDuration) > 0;
  const hasAudioDur = Number.isFinite(Number(audioDuration)) && Number(audioDuration) > 0;
  const videoDur = hasVideoDur ? round3(Number(videoDuration)) : null;
  const audioDur = hasAudioDur ? round3(Number(audioDuration)) : null;

  let durationDelta = null;
  let durationParityOk = true;
  if (hasVideoDur && hasAudioDur) {
    durationDelta = round3(audioDur - videoDur);
    if (Math.abs(durationDelta) > durationToleranceSec) {
      durationParityOk = false;
      issues.push(
        `Duration delta ${durationDelta > 0 ? '+' : ''}${durationDelta} s exceeds tolerance ±${durationToleranceSec} s (audio=${audioDur} s vs video=${videoDur} s).`,
      );
    }
  }
  if (hasVideoDur && maxLineEnd > videoDur + 0.05) {
    warnings.push(`Last spoken line ends at ${round3(maxLineEnd)} s, past video duration ${videoDur} s.`);
  }

  let lufsOk = true;
  const lufsVal = lufs !== null && lufs !== undefined && Number.isFinite(Number(lufs)) ? round2(Number(lufs)) : null;
  if (lufsVal !== null && Math.abs(lufsVal - targetLufs) > lufsTolerance) {
    lufsOk = false;
    issues.push(`Loudness ${lufsVal} LUFS is outside ${targetLufs} ± ${lufsTolerance} LUFS.`);
  }

  let truePeakOk = true;
  const tpVal = truePeak !== null && truePeak !== undefined && Number.isFinite(Number(truePeak)) ? round2(Number(truePeak)) : null;
  if (tpVal !== null && tpVal > maxTruePeakDb + 0.001) {
    truePeakOk = false;
    issues.push(`True peak ${tpVal} dBTP exceeds ceiling ${maxTruePeakDb} dBTP.`);
  }

  const alignSource = Array.isArray(alignmentLines)
    ? alignmentLines
    : rows.filter((r) => r.word_match !== undefined || r.match !== undefined || r.align_mean !== undefined);
  const failedAlignmentLines = [];
  const excusedAlignmentLines = [];
  const alignmentDetails = [];
  for (let i = 0; i < alignSource.length; i += 1) {
    const entry = alignSource[i];
    const lineId = entry.line || formatLineId(i);
    const res = evaluateLineAlignment({ ...entry, lang: entry.lang || lang }, options);
    alignmentDetails.push({ line: lineId, ...res });
    if (!res.pass) {
      failedAlignmentLines.push(lineId);
      issues.push(`Alignment failed on ${lineId}: ${res.reason}.`);
    } else if (res.minWordExcused) {
      excusedAlignmentLines.push(lineId);
    }
  }

  const checks = {
    hasLines: rows.length > 0,
    noOverlap: overlaps.length === 0,
    minGapOk: tightGaps.length === 0 && overlaps.length === 0,
    atempoOk: maxAtempoSeen <= maxAtempoLimit + 0.001,
    durationParityOk,
    lufsOk,
    truePeakOk,
    alignmentOk: failedAlignmentLines.length === 0,
  };

  return {
    ok: issues.length === 0,
    lang: String(lang || '').trim().toLowerCase(),
    checks,
    metrics: {
      lineCount: rows.length,
      overlapCount: overlaps.length,
      overlaps,
      tightGaps,
      minGapSeen,
      maxAtempo: round4(maxAtempoSeen),
      maxLineEnd: round3(maxLineEnd),
      videoDuration: videoDur,
      audioDuration: audioDur,
      durationDelta,
      lufs: lufsVal,
      truePeak: tpVal,
      failedAlignmentLines,
      excusedAlignmentLines,
      alignmentDetails,
    },
    issues,
    warnings,
  };
}
