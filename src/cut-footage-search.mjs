// Studio Cut Stage 3 (v0.6.290): Pure-ESM Searchable Footage Bin scorer, subtitle parser, and index entry builders.
// Zero DOM, zero Electron, zero Node I/O — shared safely across the Editor UI, Electron main-process indexer,
// Playwright fixtures, and the MCP plugin bundle.

export const FOOTAGE_SEARCH_KINDS = Object.freeze(['all', 'dialogue', 'visual']);
export const FOOTAGE_MATCH_KINDS = Object.freeze(['dialogue', 'visual', 'note']);

export const VIDEO_EXT_RE = /\.(mp4|mov|mkv|webm|avi|m4v)$/i;
export const AUDIO_EXT_RE = /\.(wav|mp3|m4a|aac|flac|ogg|opus)$/i;
export const PICTURE_EXT_RE = /\.(png|jpe?g|webp|bmp)$/i;
export const MEDIA_EXT_RE = /\.(mp4|mov|mkv|webm|avi|m4v|png|jpe?g|webp|bmp|wav|mp3|m4a|aac|flac|ogg|opus)$/i;

const WORD_RE = /\p{L}[\p{L}\p{N}'-]*|\p{N}+/gu;
const MAX_QUERY_TERMS = 24;
const SNIPPET_MAX = 140;

const round3 = (n) => Math.round(Number(n) * 1000) / 1000;

export function mediaKindForPath(filePath) {
  const s = String(filePath || '').trim();
  if (!s) return '';
  if (VIDEO_EXT_RE.test(s)) return 'video';
  if (AUDIO_EXT_RE.test(s)) return 'sound';
  if (PICTURE_EXT_RE.test(s)) return 'picture';
  return '';
}

export function clipDisplayName(filePath) {
  const s = String(filePath || '').trim();
  if (!s) return '';
  const parts = s.split(/[\\/]+/);
  return parts[parts.length - 1] || s;
}

export function normalizePathId(filePath) {
  return String(filePath || '').trim().replaceAll('\\', '/').toLowerCase();
}

export function tokenizeText(text) {
  const s = String(text || '').toLowerCase();
  const found = s.match(WORD_RE);
  return found ? found : [];
}

export function tokenizeQuery(query) {
  const raw = String(query || '').trim();
  const tokens = tokenizeText(raw);
  const terms = [];
  const seen = new Set();
  for (const tok of tokens) {
    if (!seen.has(tok)) {
      seen.add(tok);
      terms.push(tok);
      if (terms.length >= MAX_QUERY_TERMS) break;
    }
  }
  return { raw, phrase: tokens.join(' '), terms };
}

function parseTimestamp(raw) {
  const m = /^(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/.exec(String(raw || '').trim());
  if (!m) return NaN;
  const h = m[1] !== undefined ? Number(m[1]) : 0;
  const min = Number(m[2]);
  const sec = Number(m[3]);
  const ms = m[4] ? Number(m[4].padEnd(3, '0')) : 0;
  if (!Number.isFinite(h) || !Number.isFinite(min) || !Number.isFinite(sec) || !Number.isFinite(ms)) return NaN;
  return round3(h * 3600 + min * 60 + sec + ms / 1000);
}

/**
 * Parses both `.srt` (`00:00:01,500 --> 00:00:04,200`) and `.vtt` (`00:01.500 --> 00:04.200`) subtitle text
 * into `[{ start, end, text }]`, stripping cue numbers, VTT settings, and inline markup cleanly.
 */
export function parseSrtVtt(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (!clean.trim()) return [];
  const blocks = clean.split(/\n{2,}/);
  const cues = [];
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lines.length) continue;
    const first = lines[0];
    if (/^(WEBVTT|NOTE|STYLE|REGION)\b/i.test(first)) continue;
    const timingIdx = lines.findIndex((l) => l.includes('-->'));
    if (timingIdx < 0) continue;
    const timingLine = lines[timingIdx];
    const parts = timingLine.split('-->');
    if (parts.length < 2) continue;
    const start = parseTimestamp(parts[0].trim().split(/\s+/)[0]);
    const end = parseTimestamp(parts[1].trim().split(/\s+/)[0]);
    if (!Number.isFinite(start) || !Number.isFinite(end) || !(end > start)) continue;
    const cueText = lines
      .slice(timingIdx + 1)
      .join(' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\{\\[^}]+\}/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cueText) continue;
    cues.push({ start, end, text: cueText });
  }
  return cues;
}

function cleanWords(words) {
  if (!Array.isArray(words)) return [];
  const out = [];
  for (const w of words) {
    if (!w || typeof w !== 'object') continue;
    const word = String(w.word ?? w.text ?? '').trim();
    const start = Number(w.start);
    const end = Number(w.end);
    if (!word || !Number.isFinite(start) || !Number.isFinite(end) || end < start) continue;
    const s = Math.max(0, start);
    const e = Math.max(s, end);
    out.push({ word, start: round3(s), end: round3(e) });
  }
  return out;
}

/** Converts parsed `.timings.json` narration timings into timestamped dialogue search entries. */
export function buildEntriesFromTimings(file, timings, meta = {}) {
  const pathStr = String(file || '').trim();
  if (!pathStr || !timings) return [];
  const segments = Array.isArray(timings) ? timings : Array.isArray(timings.segments) ? timings.segments : [];
  const clipName = String(meta.clipName || clipDisplayName(pathStr));
  const mediaKind = String(meta.mediaKind || mediaKindForPath(pathStr) || 'sound');
  const shotNumber = String(meta.shotNumber || '');
  const source = String(meta.source || 'timings');
  const entries = [];
  for (const seg of segments) {
    if (!seg || typeof seg !== 'object') continue;
    const text = String(seg.text || '').replace(/\s+/g, ' ').trim();
    const words = cleanWords(seg.words);
    const segText = text || words.map((w) => w.word).join(' ').trim();
    if (!segText) continue;
    const rawStart = Number(seg.start);
    const rawEnd = Number(seg.end);
    const start = Number.isFinite(rawStart) ? round3(Math.max(0, rawStart)) : (words[0]?.start ?? 0);
    const end = Number.isFinite(rawEnd) && rawEnd >= start
      ? round3(rawEnd)
      : (words.length ? round3(Math.max(start, words[words.length - 1].end)) : start);
    entries.push({
      file: pathStr,
      clipName,
      mediaKind,
      shotNumber,
      start,
      end,
      matchKind: 'dialogue',
      source,
      text: segText,
      words,
    });
  }
  return entries;
}

/** Converts parsed `.srt`/`.vtt` cues into timestamped dialogue search entries. */
export function buildEntriesFromSubtitles(file, cues, meta = {}) {
  const pathStr = String(file || '').trim();
  if (!pathStr || !Array.isArray(cues)) return [];
  const clipName = String(meta.clipName || clipDisplayName(pathStr));
  const mediaKind = String(meta.mediaKind || mediaKindForPath(pathStr) || 'video');
  const shotNumber = String(meta.shotNumber || '');
  const source = String(meta.source || 'subtitle');
  const entries = [];
  for (const cue of cues) {
    if (!cue || typeof cue !== 'object') continue;
    const text = String(cue.text || '').replace(/\s+/g, ' ').trim();
    const start = Number(cue.start);
    const end = Number(cue.end);
    if (!text || !Number.isFinite(start) || !Number.isFinite(end) || !(end > start)) continue;
    const s = Math.max(0, start);
    const e = Math.max(s, end);
    if (!(e > s)) continue;
    entries.push({
      file: pathStr,
      clipName,
      mediaKind,
      shotNumber,
      start: round3(s),
      end: round3(e),
      matchKind: 'dialogue',
      source,
      text,
      words: [],
    });
  }
  return entries;
}

function joinTextParts(parts) {
  return parts
    .flatMap((part) => (Array.isArray(part) ? part : [part]))
    .map((v) => String(v || '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' · ');
}

function extractDialogueText(shot) {
  const parts = [];
  if (typeof shot.dialogue === 'string' && shot.dialogue.trim()) parts.push(shot.dialogue.trim());
  if (Array.isArray(shot.lines)) {
    for (const line of shot.lines) {
      if (typeof line === 'string' && line.trim()) parts.push(line.trim());
      else if (line && typeof line === 'object') {
        const speaker = String(line.speaker || '').trim();
        const spoken = String(line.line || line.text || '').trim();
        if (spoken) parts.push(speaker ? `${speaker}: "${spoken}"` : spoken);
      }
    }
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

function extractShotVoiceFiles(shot) {
  const out = [];
  const collect = (list) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      const f = typeof item === 'string' ? item : item?.file || item?.path || '';
      if (typeof f === 'string' && f.trim()) out.push(f.trim());
    }
  };
  collect(shot.audio);
  collect(shot.voices);
  collect(shot.voiceFiles);
  return [...new Set(out)];
}

function firstNonEmptyString(values) {
  for (const v of values) {
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return '';
}

/** Converts a Studio film board (`shots[]` and `scenes[]`) into visual, dialogue, and note entries. */
export function buildEntriesFromBoard(board) {
  if (!board || typeof board !== 'object') return [];
  const scenesById = new Map();
  for (const scene of Array.isArray(board.scenes) ? board.scenes : []) {
    if (!scene || typeof scene !== 'object') continue;
    const key = String(scene.scene ?? scene.id ?? '').trim();
    if (key) scenesById.set(key, scene);
  }
  const entries = [];
  for (const shot of Array.isArray(board.shots) ? board.shots : []) {
    if (!shot || typeof shot !== 'object') continue;
    const primary = firstNonEmptyString([
      shot.picked,
      shot.chosen,
      shot.file,
      shot.takes?.[0]?.file,
      shot.clip,
      shot.video,
      shot.still,
    ]);
    const shotNumber = String(shot.number ?? shot.id ?? '').trim();
    const duration = Number(shot.duration) > 0 ? round3(Number(shot.duration)) : 0;
    const scene = scenesById.get(String(shot.scene ?? '').trim()) || null;
    const voiceFiles = extractShotVoiceFiles(shot);

    if (primary) {
      const clipName = clipDisplayName(primary);
      const mediaKind = mediaKindForPath(primary) || 'video';
      const visualText = joinTextParts([
        shot.title,
        shot.action,
        shot.location,
        shot.characters,
        shot.lighting,
        shot.camera,
        shot.cameraMove,
        shot.emotion,
        shot.brief,
        shot.inFrame,
        shot.propsStart,
        shot.propsEnd,
        shot.stillPrompt,
        shot.videoPrompt,
        scene?.title,
        scene?.description,
      ]);
      if (visualText) {
        entries.push({
          file: primary,
          clipName,
          mediaKind,
          shotNumber,
          start: 0,
          end: duration,
          matchKind: 'visual',
          source: 'board',
          text: visualText,
          words: [],
        });
      }
      const noteText = joinTextParts([shot.note, scene?.note]);
      if (noteText) {
        entries.push({
          file: primary,
          clipName,
          mediaKind,
          shotNumber,
          start: 0,
          end: duration,
          matchKind: 'note',
          source: 'board-note',
          text: noteText,
          words: [],
        });
      }
      const dialogueText = extractDialogueText(shot);
      if (dialogueText) {
        entries.push({
          file: primary,
          clipName,
          mediaKind,
          shotNumber,
          start: 0,
          end: duration,
          matchKind: 'dialogue',
          source: 'board-dialogue',
          text: dialogueText,
          words: [],
        });
      }
    }

    const dialogueText = extractDialogueText(shot);
    if (dialogueText && voiceFiles.length) {
      for (const voiceFile of voiceFiles) {
        entries.push({
          file: voiceFile,
          clipName: clipDisplayName(voiceFile),
          mediaKind: mediaKindForPath(voiceFile) || 'sound',
          shotNumber,
          start: 0,
          end: duration,
          matchKind: 'dialogue',
          source: 'board-voice',
          text: dialogueText,
          words: [],
        });
      }
    }
  }
  return entries;
}

/** Converts discovered media files plus optional cached tags/transcripts into searchable entries. */
export function buildEntriesFromMediaFiles(files = [], cachedIndex = null) {
  const entries = [];
  const tagsMap = cachedIndex && typeof cachedIndex.tags === 'object' && cachedIndex.tags ? cachedIndex.tags : {};
  const transcriptMap = cachedIndex && typeof cachedIndex.transcripts === 'object' && cachedIndex.transcripts ? cachedIndex.transcripts : {};

  for (const raw of Array.isArray(files) ? files : []) {
    const filePath = typeof raw === 'string' ? raw.trim() : firstNonEmptyString([raw?.file, raw?.path]);
    if (!filePath) continue;
    const clipName = (typeof raw === 'object' && raw?.clipName) ? String(raw.clipName) : clipDisplayName(filePath);
    const mediaKind = (typeof raw === 'object' && raw?.mediaKind) ? String(raw.mediaKind) : (mediaKindForPath(filePath) || 'video');
    const shotNumber = (typeof raw === 'object' && raw?.shotNumber) ? String(raw.shotNumber) : '';
    const duration = (typeof raw === 'object' && Number(raw?.duration) > 0) ? round3(Number(raw.duration)) : 0;

    // Split filename stem on delimiters so `bridge_rain_wide.mp4` matches `bridge`, `rain`, `wide`.
    const stem = clipName.replace(/\.[^.]+$/, '').replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (stem) {
      entries.push({
        file: filePath,
        clipName,
        mediaKind,
        shotNumber,
        start: 0,
        end: duration,
        matchKind: 'visual',
        source: 'filename',
        text: stem,
        words: [],
      });
    }

    const key = normalizePathId(filePath);
    const cachedTags = tagsMap[key] ?? tagsMap[filePath] ?? (typeof raw === 'object' ? raw?.tags : null);
    const tagText = Array.isArray(cachedTags) ? joinTextParts(cachedTags) : String(cachedTags || '').trim();
    if (tagText) {
      entries.push({
        file: filePath,
        clipName,
        mediaKind,
        shotNumber,
        start: 0,
        end: duration,
        matchKind: 'visual',
        source: 'tags',
        text: tagText,
        words: [],
      });
    }

    const cachedTranscript = transcriptMap[key] ?? transcriptMap[filePath] ?? (typeof raw === 'object' ? raw?.transcript : null);
    if (Array.isArray(cachedTranscript) && cachedTranscript.length) {
      entries.push(...buildEntriesFromTimings(filePath, cachedTranscript, { clipName, mediaKind, shotNumber, source: 'cache' }));
    } else if (typeof cachedTranscript === 'string' && cachedTranscript.trim()) {
      entries.push({
        file: filePath,
        clipName,
        mediaKind,
        shotNumber,
        start: 0,
        end: duration,
        matchKind: 'dialogue',
        source: 'cache',
        text: cachedTranscript.replace(/\s+/g, ' ').trim(),
        words: [],
      });
    }
  }
  return entries;
}

function tightenWindow(entry, terms, phrase) {
  const baseStart = Number.isFinite(Number(entry.start)) ? round3(Math.max(0, Number(entry.start))) : 0;
  const baseEnd = Number.isFinite(Number(entry.end)) && Number(entry.end) >= baseStart ? round3(Number(entry.end)) : baseStart;
  const words = Array.isArray(entry.words) ? entry.words : [];
  if (!words.length || !terms.length) return { start: baseStart, end: baseEnd };

  const wordTokens = words.map((w) => tokenizeText(w.word));
  const phraseTerms = phrase ? phrase.split(' ').filter(Boolean) : [];

  // Prefer contiguous phrase match in word timestamps when available.
  if (phraseTerms.length >= 2) {
    for (let i = 0; i <= wordTokens.length - phraseTerms.length; i += 1) {
      let ok = true;
      for (let j = 0; j < phraseTerms.length; j += 1) {
        if (!wordTokens[i + j].includes(phraseTerms[j])) { ok = false; break; }
      }
      if (ok) {
        const wStart = words[i].start;
        const wEnd = words[i + phraseTerms.length - 1].end;
        const padStart = Math.max(baseStart, wStart - 0.2);
        const padEnd = baseEnd > baseStart ? Math.min(baseEnd, wEnd + 0.25) : (wEnd + 0.25);
        return { start: round3(padStart), end: round3(Math.max(padStart, padEnd)) };
      }
    }
  }

  // Otherwise narrow around the matched word positions.
  const hitIndices = [];
  for (let i = 0; i < wordTokens.length; i += 1) {
    const toks = wordTokens[i];
    if (toks.some((t) => terms.some((q) => t === q || (q.length >= 2 && t.startsWith(q))))) {
      hitIndices.push(i);
    }
  }
  if (!hitIndices.length) return { start: baseStart, end: baseEnd };
  const first = words[hitIndices[0]];
  const last = words[hitIndices[hitIndices.length - 1]];
  const padStart = Math.max(baseStart, first.start - 0.2);
  const padEnd = baseEnd > baseStart ? Math.min(baseEnd, last.end + 0.25) : (last.end + 0.25);
  return { start: round3(padStart), end: round3(Math.max(padStart, padEnd)) };
}

function buildSnippet(text, terms, phrase) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= SNIPPET_MAX) return clean;
  const lower = clean.toLowerCase();
  let anchor = -1;
  if (phrase && phrase.length >= 2) anchor = lower.indexOf(phrase);
  if (anchor < 0) {
    for (const term of terms) {
      const idx = lower.indexOf(term);
      if (idx >= 0 && (anchor < 0 || idx < anchor)) anchor = idx;
    }
  }
  if (anchor < 0) return `${clean.slice(0, SNIPPET_MAX - 1).trimEnd()}…`;
  const lead = Math.max(0, anchor - 42);
  const tail = Math.min(clean.length, lead + SNIPPET_MAX);
  const start = lead > 0 ? (clean.indexOf(' ', lead) > 0 && clean.indexOf(' ', lead) < anchor ? clean.indexOf(' ', lead) + 1 : lead) : 0;
  let end = tail;
  if (end < clean.length) {
    const sp = clean.lastIndexOf(' ', end);
    if (sp > anchor + 16) end = sp;
  }
  const core = clean.slice(start, end).trim();
  return `${start > 0 ? '…' : ''}${core}${end < clean.length ? '…' : ''}`;
}

const SOURCE_BONUS = {
  timings: 1.25,
  subtitle: 1.15,
  cache: 1.1,
  tags: 1.0,
  'board-dialogue': 0.9,
  'board-voice': 0.85,
  board: 0.8,
  'board-note': 0.7,
  filename: 0.0,
};

function matchesKindFilter(entryKind, filterKind) {
  if (filterKind === 'all') return true;
  if (filterKind === 'dialogue') return entryKind === 'dialogue';
  if (filterKind === 'visual') return entryKind === 'visual' || entryKind === 'note';
  return true;
}

/**
 * Deterministic zero-GPU scorer over indexed footage entries.
 * Returns `{ query, kind, totalHits, hits }` ranked by relevance, deduplicated per clip window.
 */
export function searchFootageIndex(entries = [], { query = '', kind = 'all', limit = 12 } = {}) {
  const cleanKind = FOOTAGE_SEARCH_KINDS.includes(kind) ? kind : 'all';
  const maxHits = Math.max(1, Math.min(30, Math.round(Number(limit) || 12)));
  const { raw, phrase, terms } = tokenizeQuery(query);
  if (!terms.length) return { query: raw, kind: cleanKind, totalHits: 0, hits: [] };

  const scored = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!entry || typeof entry !== 'object' || !entry.file || !entry.text) continue;
    const matchKind = FOOTAGE_MATCH_KINDS.includes(entry.matchKind) ? entry.matchKind : 'visual';
    if (!matchesKindFilter(matchKind, cleanKind)) continue;

    const entryTokens = tokenizeText(entry.text);
    if (!entryTokens.length) continue;
    const tokenSet = new Set(entryTokens);
    const normTokensJoined = entryTokens.join(' ');
    const normRaw = String(entry.text).toLowerCase();

    let score = 0;
    const matchedTerms = [];
    for (const term of terms) {
      if (tokenSet.has(term)) {
        score += 2.5;
        matchedTerms.push(term);
      } else if (term.length >= 2 && entryTokens.some((tok) => tok.length > term.length && tok.startsWith(term))) {
        score += 1.3;
        matchedTerms.push(term);
      } else if (term.length >= 3 && normRaw.includes(term)) {
        score += 0.75;
        matchedTerms.push(term);
      }
    }
    if (!matchedTerms.length) continue;

    if (terms.length >= 2 && matchedTerms.length === terms.length) score += 4.0;
    if (phrase && terms.length >= 2 && normTokensJoined.includes(phrase)) score += 6.0;
    else if (terms.length === 1 && tokenSet.has(terms[0])) score += 1.5;

    score += SOURCE_BONUS[entry.source] ?? 0.4;
    const window = tightenWindow(entry, matchedTerms, phrase);

    scored.push({
      file: String(entry.file),
      clipName: String(entry.clipName || clipDisplayName(entry.file)),
      mediaKind: String(entry.mediaKind || mediaKindForPath(entry.file) || 'video'),
      ...(entry.shotNumber ? { shotNumber: String(entry.shotNumber) } : {}),
      start: window.start,
      end: window.end,
      score: Math.round(score * 100) / 100,
      matchKind,
      snippet: buildSnippet(entry.text, matchedTerms, phrase),
      matchedTerms,
    });
  }

  // Deterministic ordering before deduplication so the strongest hit per clip window wins.
  scored.sort((a, b) => (
    b.score - a.score
    || a.file.localeCompare(b.file)
    || a.start - b.start
    || a.matchKind.localeCompare(b.matchKind)
  ));

  const deduped = [];
  for (const hit of scored) {
    const normFile = normalizePathId(hit.file);
    const existing = deduped.find((other) => (
      normalizePathId(other.file) === normFile
      && other.matchKind === hit.matchKind
      && Math.abs(other.start - hit.start) < 0.75
      && Math.abs(other.end - hit.end) < 0.75
    ));
    if (existing) {
      for (const t of hit.matchedTerms) {
        if (!existing.matchedTerms.includes(t)) existing.matchedTerms.push(t);
      }
      continue;
    }
    deduped.push(hit);
  }

  return {
    query: raw,
    kind: cleanKind,
    totalHits: deduped.length,
    hits: deduped.slice(0, maxHits),
  };
}

/** Formats a subclip timestamp window (`0:02.4 – 0:05.1`), or `''` when no finite subclip span is known. */
export function formatHitRange(start, end) {
  const a = Number(start);
  const b = Number(end);
  if (!Number.isFinite(a) || !Number.isFinite(b) || !(b > a)) return '';
  const fmt = (sec) => {
    const mins = Math.floor(sec / 60);
    const rem = sec - mins * 60;
    const whole = Math.floor(rem);
    const tenths = Math.floor((rem - whole) * 10 + 1e-6);
    return `${mins}:${String(whole).padStart(2, '0')}.${tenths}`;
  };
  return `${fmt(a)} – ${fmt(b)}`;
}

/** Splits a snippet into safe plain/highlighted segments for React rendering without HTML injection. */
export function splitHighlightSegments(snippet, matchedTerms = []) {
  const text = String(snippet || '');
  const terms = [...new Set((Array.isArray(matchedTerms) ? matchedTerms : []).map((t) => String(t || '').trim()).filter((t) => t.length >= 2))]
    .sort((a, b) => b.length - a.length);
  if (!text || !terms.length) return [{ text, hit: false }];
  const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(`(${escaped.join('|')})`, 'gi');
  const out = [];
  let last = 0;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push({ text: text.slice(last, m.index), hit: false });
    out.push({ text: m[0], hit: true });
    last = m.index + m[0].length;
    if (m[0].length === 0) break;
  }
  if (last < text.length) out.push({ text: text.slice(last), hit: false });
  return out.length ? out : [{ text, hit: false }];
}
