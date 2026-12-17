// Pure long-story indexer and deterministic natural dialogue review helpers (Track 2D).
// Client-generalized for any language, script format, and local or cloud writer model (zero Node/Electron deps).

const CJK_CHAR_RE = /[\u4E00-\u9FFF\u3400-\u4DBF\u3040-\u309F\u30A0-\u30FF\uAC00-\uD7AF]/g;
const WORD_TOKEN_RE = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;
const ENGLISH_HEADING_RE = /^\s*(?:#{1,6}\s*)?(?:\*\*)?\s*(chapter|act|episode|scene|part)\s+([IVXLCDM]+|\d+[a-z]?|one|two|three|four|five|six|seven|eight|nine|ten)\b(?:\s*([:.—–-])\s*(.*)|\s+(.*))?(?:\*\*)?\s*$/i;
const MARKDOWN_HEADING_RE = /^\s*(#{1,6})\s+(.+?)\s*$/;
const CJK_HEADING_RE = /^\s*(?:#{1,6}\s*)?(?:\*\*)?\s*(第\s*[0-9０-９一二三四五六七八九十百千零〇两兩]+\s*[章集幕场場節节话話回部篇](?:\s*[:：.—–-]?\s*.*)?)\s*(?:\*\*)?\s*$/;

const STOP_NAMES = new Set([
  'the', 'and', 'but', 'for', 'nor', 'yet', 'so', 'or', 'in', 'on', 'at', 'to', 'from', 'by', 'of', 'as',
  'with', 'without', 'into', 'onto', 'over', 'under', 'after', 'before', 'while', 'during', 'until', 'unless',
  'when', 'where', 'why', 'how', 'who', 'what', 'which', 'whom', 'whose', 'that', 'this', 'these', 'those',
  'there', 'here', 'then', 'now', 'soon', 'later', 'still', 'just', 'only', 'even', 'also', 'well', 'okay',
  'meanwhile', 'suddenly', 'finally', 'however', 'therefore', 'although', 'because', 'since', 'though',
  'once', 'twice', 'again', 'already', 'never', 'always', 'sometimes', 'maybe', 'perhaps',
  'she', 'he', 'they', 'we', 'you', 'it', 'her', 'his', 'their', 'our', 'your', 'my', 'its', 'hers', 'theirs',
  'yes', 'no', 'not', 'all', 'some', 'any', 'every', 'each', 'both', 'few', 'more', 'most', 'other', 'another',
  'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'chapter', 'scene', 'act', 'episode', 'part', 'section', 'prologue', 'epilogue', 'title',
  'int', 'ext', 'day', 'night', 'morning', 'evening', 'afternoon', 'dawn', 'dusk', 'midnight',
  'fade', 'cut', 'dissolve', 'continued', 'cont', 'pov', 'vo', 'os', 'beat', 'pause', 'silence',
  'inside', 'outside', 'across', 'around', 'through', 'behind', 'between', 'above', 'below', 'back',
  'everyone', 'everybody', 'someone', 'somebody', 'anyone', 'anybody', 'nobody', 'nothing', 'everything', 'something',
  'wait', 'look', 'listen', 'hold', 'stop', 'come', 'tell', 'give', 'take', 'keep', 'make', 'let',
  'please', 'sorry', 'thank', 'thanks', 'hello', 'hey', 'hi', 'good', 'right', 'sure', 'really', 'actually',
  'dr', 'mr', 'mrs', 'ms',
]);

const DIALOGUE_CLICHE_RULES = [
  {
    kind: 'exposition-filler',
    pattern: /\bas you (?:already |well )?know\b/gi,
    hint: 'Cut exposition disguised as a reminder; show disagreement or action instead.',
  },
  {
    kind: 'exposition-filler',
    pattern: /\bneed I remind you\b/gi,
    hint: 'Replace this rhetorical setup with the direct stake or consequence.',
  },
  {
    kind: 'exposition-filler',
    pattern: /\blet me explain(?: everything)?\b/gi,
    hint: 'Skip the announcement and deliver the new fact or emotional beat directly.',
  },
  {
    kind: 'melodrama-trope',
    pattern: /\bwe(?:'re| are) not so different\b/gi,
    hint: 'Avoid stock foil clichés; reveal the shared flaw through a concrete choice.',
  },
  {
    kind: 'melodrama-trope',
    pattern: /\blisten to me(?: very)? carefully\b/gi,
    hint: 'Drop the command filler and tighten the urgent detail that follows.',
  },
  {
    kind: 'melodrama-trope',
    pattern: /\bdo you understand what that means\b/gi,
    hint: 'Show the consequence visually instead of asking the listener to underline it.',
  },
  {
    kind: 'melodrama-trope',
    pattern: /\bthis changes everything\b/gi,
    hint: 'Name the specific plan or relationship that broke rather than summarizing stakes.',
  },
  {
    kind: 'melodrama-trope',
    pattern: /\bnothing will ever be the same\b/gi,
    hint: 'Ground the shift in one concrete detail that is different now.',
  },
  {
    kind: 'melodrama-trope',
    pattern: /\byou just don't understand\b/gi,
    hint: 'State the exact thing the other character missed or refuses to see.',
  },
  {
    kind: 'melodrama-trope',
    pattern: /\bmark my words\b/gi,
    hint: 'Replace with a specific threat, decision, or exit action.',
  },
  {
    kind: 'on-the-nose-emotion',
    pattern: /\bI feel so (?:angry|betrayed|sad|hurt|scared|afraid|alone|hopeless|happy|excited|guilty|ashamed|devastated|broken|empty|confused)\b(?:\s+right now)?/gi,
    hint: 'Show the feeling through subtext, deflection, or physical action instead of naming it.',
  },
  {
    kind: 'on-the-nose-emotion',
    pattern: /\bI am (?:so |truly |deeply )?(?:betrayed|heartbroken|devastated|terrified|furious|conflicted)\b/gi,
    hint: 'Let behavior or what the speaker avoids saying carry the emotion.',
  },
  {
    kind: 'on-the-nose-emotion',
    pattern: /\byou broke my heart\b/gi,
    hint: 'Replace the summary line with a concrete shared detail or quiet reaction.',
  },
  {
    kind: 'on-the-nose-emotion',
    pattern: /\bI just want you to know\b/gi,
    hint: 'Cut the throat-clearing preamble and start on the real request or confession.',
  },
  {
    kind: 'punctuation-melodrama',
    pattern: /(?:!{2,}|\?{2,}|!\?|\?!)/g,
    hint: 'Use single punctuation; let word choice and timing carry intensity.',
  },
  {
    kind: 'punctuation-melodrama',
    pattern: /(?:\.{4,}|(?:\.{3}|…)[^.\r\n]*(?:\.{3}|…))/g,
    hint: 'Trim repeated ellipses into one clean pause or action beat.',
  },
];

const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;

function countScriptMetrics(text) {
  const str = String(text || '');
  const cjkMatches = str.match(CJK_CHAR_RE);
  const cjkChars = cjkMatches ? cjkMatches.length : 0;
  const nonCjkText = str.replace(CJK_CHAR_RE, ' ');
  const wordMatches = nonCjkText.match(WORD_TOKEN_RE);
  const nonCjkWords = wordMatches ? wordMatches.length : 0;
  const wordCount = nonCjkWords + cjkChars;
  const effectiveEnglishUnits = nonCjkWords + (cjkChars / 1.6);
  const estimatedMinutes = wordCount > 0 ? round2((nonCjkWords / 150) + (cjkChars / 240)) : 0;
  return {
    nonCjkWords,
    cjkChars,
    wordCount,
    charCount: str.length,
    effectiveEnglishUnits,
    estimatedMinutes,
  };
}

function cleanHeadingText(raw) {
  return String(raw || '')
    .replace(/^\s*#{1,6}\s*/, '')
    .replace(/^\s*\*\*|\*\*\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectHeading(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed || trimmed.length > 140) return '';

  if (CJK_HEADING_RE.test(trimmed)) {
    return cleanHeadingText(trimmed);
  }

  const eng = ENGLISH_HEADING_RE.exec(trimmed);
  if (eng) {
    const hasMarkup = /^\s*(?:#|\*\*)/.test(trimmed);
    const hasSep = Boolean(eng[3]);
    const rest = String(eng[4] || eng[5] || '').trim();
    const restWords = rest ? rest.split(/\s+/).length : 0;
    const looksLikeTitle = !rest
      || hasMarkup
      || hasSep
      || (/^[A-Z0-9"“(\[]/.test(rest) && restWords <= 8 && !/[.!?]$/.test(rest));
    if (looksLikeTitle) return cleanHeadingText(trimmed);
  }

  const md = MARKDOWN_HEADING_RE.exec(trimmed);
  if (md) {
    return cleanHeadingText(md[2]);
  }

  return '';
}

function extractTopCharacters(text, limit = 5) {
  const scores = new Map();
  const displayForms = new Map();

  const bump = (rawName, weight) => {
    const clean = String(rawName || '').replace(/^[^A-Za-z\p{L}]+|[^A-Za-z\p{L}'’-]+$/gu, '').trim();
    if (!clean || clean.length < 2) return;
    const lower = clean.toLowerCase();
    if (STOP_NAMES.has(lower)) return;
    scores.set(lower, (scores.get(lower) || 0) + weight);
    const prev = displayForms.get(lower);
    const isAllUpper = clean === clean.toUpperCase() && /[A-Z]/.test(clean);
    if (!prev || (prev === prev.toUpperCase() && !isAllUpper)) {
      displayForms.set(lower, isAllUpper ? clean[0] + clean.slice(1).toLowerCase() : clean);
    }
  };

  for (const line of String(text || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // English / Latin speaker cue: "MAYA: Hello" or "Dr. Rao (softly): Wait"
    const latinCue = /^([A-Z][\p{L}0-9'’.-]{1,20}(?:\s+[A-Z][\p{L}0-9'’.-]{1,18})?)\s*(?:\([^)]*\))?\s*:/u.exec(trimmed);
    if (latinCue) {
      const candidate = latinCue[1].trim();
      const firstWord = candidate.split(/\s+/)[0].replace(/\.+$/, '').toLowerCase();
      if (!STOP_NAMES.has(firstWord)) {
        bump(candidate, 4);
      }
    }

    // CJK speaker cue: "小明：快走"
    const cjkCue = /^([\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]{1,6})\s*[:：]/u.exec(trimmed);
    if (cjkCue) {
      const name = cjkCue[1];
      scores.set(name, (scores.get(name) || 0) + 3);
      displayForms.set(name, name);
    }

    // Capitalized name tokens inside narrative/dialogue lines
    const tokens = trimmed.matchAll(/\b([A-Z][a-zA-Z'’-]{1,22})\b/g);
    for (const match of tokens) {
      bump(match[1], 1);
    }
  }

  return [...scores.entries()]
    .sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([key]) => displayForms.get(key) || key);
}

function makeExcerpt(text, fallbackHeading = '', maxLen = 160) {
  const compact = String(text || '').replace(/\s+/g, ' ').trim();
  const base = compact || String(fallbackHeading || '').trim();
  if (base.length <= maxLen) return base;
  return `${base.slice(0, maxLen - 1).trimEnd()}…`;
}

function splitUntitledIntoChunks(lines, rawText, targetWords = 600) {
  const totalMetrics = countScriptMetrics(rawText);
  if (totalMetrics.effectiveEnglishUnits <= targetWords * 1.25) {
    return [{
      heading: 'Section 1',
      startLine: 1,
      endLine: lines.length,
      text: rawText,
      bodyText: rawText,
    }];
  }

  const chunkCount = Math.max(2, Math.round(totalMetrics.effectiveEnglishUnits / targetWords));
  const perChunk = totalMetrics.effectiveEnglishUnits / chunkCount;

  // Single-line or very few-line long text: slice words evenly into ~600-word sections.
  if (lines.length < chunkCount) {
    const words = rawText.trim().split(/\s+/);
    if (words.length >= chunkCount) {
      const step = Math.ceil(words.length / chunkCount);
      const sections = [];
      for (let i = 0; i < words.length; i += step) {
        const sliceText = words.slice(i, i + step).join(' ');
        sections.push({
          heading: `Section ${sections.length + 1}`,
          startLine: 1,
          endLine: lines.length,
          text: sliceText,
          bodyText: sliceText,
        });
      }
      return sections;
    }
    // CJK continuous text on a single line with no spaces
    const chars = [...rawText.trim()];
    const charStep = Math.ceil(chars.length / chunkCount);
    const sections = [];
    for (let i = 0; i < chars.length; i += charStep) {
      const sliceText = chars.slice(i, i + charStep).join('');
      sections.push({
        heading: `Section ${sections.length + 1}`,
        startLine: 1,
        endLine: lines.length,
        text: sliceText,
        bodyText: sliceText,
      });
    }
    return sections;
  }

  const chunks = [];
  let startIdx = 0;
  let runningUnits = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const lineUnits = countScriptMetrics(lines[i]).effectiveEnglishUnits;
    runningUnits += lineUnits;
    const isLast = i === lines.length - 1;
    const nextBlank = !isLast && !lines[i + 1].trim();
    const shouldSplit = !isLast && chunks.length < chunkCount - 1 && (
      (nextBlank && runningUnits >= perChunk * 0.78) || runningUnits >= perChunk * 1.08
    );

    if (shouldSplit || isLast) {
      const slice = lines.slice(startIdx, i + 1).join('\n');
      chunks.push({
        heading: `Section ${chunks.length + 1}`,
        startLine: startIdx + 1,
        endLine: i + 1,
        text: slice,
        bodyText: slice,
      });
      startIdx = i + 1;
      runningUnits = 0;
    }
  }
  return chunks;
}

function buildEpisodeGroupings(sections, targetEpisodeMinutes) {
  if (!sections.length) return [];
  const target = Math.max(0.25, Number(targetEpisodeMinutes) || 2);
  const groups = [];
  let current = [];
  let currentMinutes = 0;

  for (const section of sections) {
    if (!current.length) {
      current = [section];
      currentMinutes = section.estimatedMinutes;
      continue;
    }

    const withNext = currentMinutes + section.estimatedMinutes;
    const closerToTarget = Math.abs(withNext - target) <= Math.abs(currentMinutes - target);
    const shouldAdd = currentMinutes < target && (closerToTarget || withNext <= target * 1.25);

    if (shouldAdd) {
      current.push(section);
      currentMinutes = withNext;
    } else {
      groups.push(current);
      current = [section];
      currentMinutes = section.estimatedMinutes;
    }
  }
  if (current.length) groups.push(current);

  return groups.map((group, idx) => {
    const charCounts = new Map();
    for (const sec of group) {
      for (const name of sec.topCharacters) {
        charCounts.set(name, (charCounts.get(name) || 0) + 1);
      }
    }
    const characters = [...charCounts.entries()]
      .sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]))
      .slice(0, 5)
      .map(([name]) => name);

    const headings = group.map((s) => s.heading);
    const payoffHeading = headings[headings.length - 1];
    return {
      episode: idx + 1,
      label: `Episode ${idx + 1}`,
      sectionIndices: group.map((s) => s.index),
      startSection: group[0].index,
      endSection: group[group.length - 1].index,
      headings,
      wordCount: group.reduce((sum, s) => sum + s.wordCount, 0),
      estimatedMinutes: round2(group.reduce((sum, s) => sum + s.estimatedMinutes, 0)),
      characters,
      payoffHook: `Open with a 3-5s visual payoff from "${payoffHeading}", then bridge through ${headings.join(' -> ')}.`,
    };
  });
}

/**
 * Indexes a long script into compact structural sections and payoff-first episode groupings.
 */
export function indexLongScript(text, { targetEpisodeMinutes = 2 } = {}) {
  const raw = String(text ?? '');
  if (!raw.trim()) {
    return {
      totalSections: 0,
      totalWords: 0,
      totalChars: 0,
      totalEstimatedMinutes: 0,
      sections: [],
      episodeGroupings: [],
    };
  }

  const lines = raw.split(/\r?\n/);
  const headingHits = [];
  for (let i = 0; i < lines.length; i += 1) {
    const heading = detectHeading(lines[i]);
    if (heading) headingHits.push({ lineIdx: i, heading });
  }

  let rawSections = [];
  if (headingHits.length > 0) {
    const preambleText = lines.slice(0, headingHits[0].lineIdx).join('\n');
    const preambleMetrics = countScriptMetrics(preambleText);
    if (preambleMetrics.effectiveEnglishUnits >= 20) {
      rawSections.push({
        heading: 'Opening',
        startLine: 1,
        endLine: headingHits[0].lineIdx,
        text: preambleText,
        bodyText: preambleText,
      });
    }

    const parsedHeadings = headingHits.map((hit, i) => {
      const nextStart = i + 1 < headingHits.length ? headingHits[i + 1].lineIdx : lines.length;
      const bodyText = lines.slice(hit.lineIdx + 1, nextStart).join('\n');
      const fullText = lines.slice(hit.lineIdx, nextStart).join('\n');
      return {
        heading: hit.heading,
        startLine: hit.lineIdx + 1,
        endLine: nextStart,
        text: fullText,
        bodyText,
        bodyWords: countScriptMetrics(bodyText).wordCount,
      };
    });

    const hasBodies = parsedHeadings.some((s) => s.bodyWords > 0);
    rawSections.push(
      ...parsedHeadings.filter((s, idx) => !hasBodies || s.bodyWords > 0 || idx === parsedHeadings.length - 1),
    );
  } else {
    rawSections = splitUntitledIntoChunks(lines, raw, 600);
  }

  const sections = rawSections.map((sec, idx) => {
    const metrics = countScriptMetrics(sec.text);
    const charSource = sec.bodyText && sec.bodyText.trim() ? sec.bodyText : sec.text;
    const topCharacters = extractTopCharacters(charSource, 5);
    const excerpt = makeExcerpt(sec.bodyText, sec.heading, 160);
    return {
      index: idx + 1,
      heading: sec.heading,
      startLine: sec.startLine,
      endLine: sec.endLine,
      wordCount: metrics.wordCount,
      charCount: metrics.charCount,
      estimatedMinutes: metrics.estimatedMinutes,
      topCharacters,
      excerpt,
      preview: excerpt,
    };
  });

  const totalWords = sections.reduce((sum, s) => sum + s.wordCount, 0);
  const totalChars = sections.reduce((sum, s) => sum + s.charCount, 0);
  const totalEstimatedMinutes = round2(sections.reduce((sum, s) => sum + s.estimatedMinutes, 0));
  const episodeGroupings = buildEpisodeGroupings(sections, targetEpisodeMinutes);

  return {
    totalSections: sections.length,
    totalWords,
    totalChars,
    totalEstimatedMinutes,
    sections,
    episodeGroupings,
  };
}

/**
 * Formats a compact plain-English script index outline for clipboard copy or Story insertion.
 */
export function formatStoryIndexOutline(indexResult) {
  if (!indexResult || !indexResult.totalSections) {
    return 'No script sections indexed yet.';
  }
  const lines = [
    `Script outline (${indexResult.totalSections} section${indexResult.totalSections === 1 ? '' : 's'}, ${indexResult.totalWords} words, ~${indexResult.totalEstimatedMinutes} min):`,
  ];
  for (const sec of indexResult.sections) {
    const cast = sec.topCharacters?.length ? ` · Cast: ${sec.topCharacters.join(', ')}` : '';
    lines.push(`${sec.index}. ${sec.heading} (L${sec.startLine}-L${sec.endLine}, ${sec.wordCount} words, ~${sec.estimatedMinutes}m${cast})`);
  }
  if (Array.isArray(indexResult.episodeGroupings) && indexResult.episodeGroupings.length) {
    lines.push('', 'Episode groupings (payoff-first):');
    for (const ep of indexResult.episodeGroupings) {
      lines.push(`- ${ep.label} (~${ep.estimatedMinutes}m): ${ep.headings.join(' + ')} — ${ep.payoffHook}`);
    }
  }
  return lines.join('\n');
}

/**
 * Deterministically flags common AI/melodramatic dialogue filler and on-the-nose emotion lines.
 */
export function scanDialogueCliches(text) {
  const raw = String(text ?? '');
  if (!raw.trim()) return [];
  const findings = [];
  const seen = new Set();
  const lines = raw.split(/\r?\n/);

  for (let idx = 0; idx < lines.length; idx += 1) {
    const lineText = lines[idx];
    if (!lineText.trim()) continue;
    const lineNum = idx + 1;

    for (const rule of DIALOGUE_CLICHE_RULES) {
      rule.pattern.lastIndex = 0;
      let match;
      while ((match = rule.pattern.exec(lineText)) !== null) {
        const matched = match[0].trim();
        const key = `${rule.kind}:${lineNum}:${matched.toLowerCase()}`;
        if (!seen.has(key)) {
          seen.add(key);
          findings.push({
            kind: rule.kind,
            match: matched,
            line: lineNum,
            hint: rule.hint,
          });
        }
        if (match[0].length === 0) rule.pattern.lastIndex += 1;
      }
    }
  }

  return findings;
}

/**
 * Builds chat messages for any local or cloud writer model to tighten dialogue subtext
 * and natural speech without inventing plot events.
 */
export function naturalDialogueReviewMessages(text, { language = 'English' } = {}) {
  const targetLanguage = String(language || 'English').trim() || 'English';
  const script = String(text ?? '').trim();

  const system = [
    `You are a script dialogue editor working in ${targetLanguage}.`,
    'Review the spoken dialogue to make every line sound natural, specific, and driven by subtext.',
    'Rules:',
    '- Cut exposition filler, melodrama, and on-the-nose emotion announcements.',
    '- Keep each character’s distinct voice, rhythm, and relationship tension.',
    '- Do NOT invent new plot events, characters, locations, or backstory.',
    '- Keep scene headings, story order, and core meaning intact.',
    '- Return concise line-by-line suggestions: Original -> Tighter rewrite -> Brief reason.',
  ].join('\n');

  const user = [
    `Language: ${targetLanguage}`,
    'Please review and tighten the dialogue in this script excerpt:',
    '',
    script || '(No script text provided yet.)',
  ].join('\n');

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}
