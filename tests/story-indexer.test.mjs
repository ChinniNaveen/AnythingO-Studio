import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, transform } from 'esbuild';
import {
  formatStoryIndexOutline,
  indexLongScript,
  naturalDialogueReviewMessages,
  scanDialogueCliches,
} from '../src/story-indexer.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

test('indexLongScript detects English, Markdown, and CJK headings and computes section metrics', () => {
  const script = [
    '# Feature Draft',
    '',
    '## Chapter 1: Harbor Mist',
    'MAYA: Did the ferry leave without us?',
    'ARJUN: Only five minutes ago. Maya looks toward the pier as Arjun checks his watch.',
    '',
    'Act II - The Crossing',
    'Maya boards the smaller boat with Arjun.',
    'Wait, someone waves from shore.',
    '',
    '第1章 重逢',
    '小明：你终于来了。',
    '美玲点点头，转身走向站台。',
  ].join('\n');

  const indexed = indexLongScript(script, { targetEpisodeMinutes: 2 });
  assert.equal(indexed.totalSections, 3);
  assert.deepEqual(
    indexed.sections.map((s) => s.heading),
    ['Chapter 1: Harbor Mist', 'Act II - The Crossing', '第1章 重逢'],
  );

  const first = indexed.sections[0];
  assert.equal(first.index, 1);
  assert.equal(first.startLine, 3);
  assert.equal(first.endLine, 6);
  assert.ok(first.wordCount > 15);
  assert.ok(first.charCount > 60);
  assert.ok(first.estimatedMinutes > 0);
  assert.ok(first.topCharacters.includes('Maya'));
  assert.ok(first.topCharacters.includes('Arjun'));
  assert.ok(first.excerpt.length > 0 && first.excerpt.length <= 160);

  const cjk = indexed.sections[2];
  assert.ok(cjk.topCharacters.includes('小明'));
  assert.ok(cjk.wordCount > 0);
  assert.ok(cjk.estimatedMinutes > 0);
});

test('indexLongScript does not false-split prose sentences starting with Scene/Chapter and handles empty text', () => {
  const empty = indexLongScript('   \n  ');
  assert.deepEqual(empty, {
    totalSections: 0,
    totalWords: 0,
    totalChars: 0,
    totalEstimatedMinutes: 0,
    sections: [],
    episodeGroupings: [],
  });

  const proseOnly = [
    'Chapter 1 felt quiet at first.',
    'Scene 2 was never filmed because of the storm.',
  ].join('\n');
  const res = indexLongScript(proseOnly);
  assert.equal(res.totalSections, 1);
  assert.equal(res.sections[0].heading, 'Section 1');
});

test('indexLongScript falls back to balanced ~600-word sections for long untitled scripts', () => {
  const paragraph = Array.from({ length: 150 }, (_, i) => `word${i}`).join(' ');
  const multiParagraph = Array.from({ length: 12 }, () => paragraph).join('\n\n'); // 1,800 words

  const indexed = indexLongScript(multiParagraph, { targetEpisodeMinutes: 4 });
  assert.equal(indexed.totalSections, 3);
  assert.equal(indexed.totalWords, 1800);
  assert.equal(indexed.totalEstimatedMinutes, 12);
  for (const sec of indexed.sections) {
    assert.ok(sec.wordCount >= 450 && sec.wordCount <= 750, `unbalanced chunk: ${sec.wordCount}`);
  }
  assert.equal(indexed.sections[0].startLine, 1);
  assert.equal(indexed.sections.at(-1).endLine, multiParagraph.split('\n').length);

  // Also handles a single-line 1,800-word wall of text
  const singleLine = Array.from({ length: 1800 }, () => 'story').join(' ');
  const singleIndexed = indexLongScript(singleLine);
  assert.equal(singleIndexed.totalSections, 3);
  assert.equal(singleIndexed.totalWords, 1800);
});

test('indexLongScript groups consecutive sections into payoff-first episodes near targetEpisodeMinutes', () => {
  const block150 = Array.from({ length: 147 }, () => 'action').join(' ');
  const script = [
    `Scene 1: Setup\n${block150}`,
    `Scene 2: Spark\n${block150}`,
    `Scene 3: Escalation\n${block150}`,
    `Scene 4: Twist\n${block150}`,
  ].join('\n\n'); // ~1 min per scene -> 4 mins total

  const indexed = indexLongScript(script, { targetEpisodeMinutes: 2 });
  assert.equal(indexed.totalSections, 4);
  assert.equal(indexed.episodeGroupings.length, 2);
  assert.deepEqual(indexed.episodeGroupings[0].sectionIndices, [1, 2]);
  assert.deepEqual(indexed.episodeGroupings[1].sectionIndices, [3, 4]);
  assert.match(indexed.episodeGroupings[0].payoffHook, /Scene 2: Spark/);
  assert.match(indexed.episodeGroupings[1].payoffHook, /Scene 4: Twist/);

  const outline = formatStoryIndexOutline(indexed);
  assert.match(outline, /4 sections/);
  assert.match(outline, /Episode 1/);
  assert.match(outline, /Episode 2/);
});

test('scanDialogueCliches flags exposition, tropes, on-the-nose emotion, and melodrama punctuation', () => {
  const melodramatic = [
    'INT. WAREHOUSE - NIGHT',
    'MAYA: As you know, the bridge collapsed last winter.',
    'RIVAL: We are not so different, you and I.',
    'MAYA: Listen to me carefully. Do you understand what that means??',
    'RIVAL: I feel so betrayed right now!!',
    'MAYA: Wait... why... how...',
  ].join('\n');

  const findings = scanDialogueCliches(melodramatic);
  const matches = findings.map((f) => f.match.toLowerCase());
  assert.ok(matches.some((m) => m.includes('as you know')));
  assert.ok(matches.some((m) => m.includes('we are not so different')));
  assert.ok(matches.some((m) => m.includes('listen to me carefully')));
  assert.ok(matches.some((m) => m.includes('do you understand what that means')));
  assert.ok(matches.some((m) => m.includes('i feel so betrayed right now')));
  assert.ok(findings.some((f) => f.kind === 'punctuation-melodrama' && f.line === 4));
  assert.ok(findings.some((f) => f.kind === 'punctuation-melodrama' && f.line === 5));
  assert.ok(findings.some((f) => f.kind === 'punctuation-melodrama' && f.line === 6));
  for (const item of findings) {
    assert.ok(item.line >= 2);
    assert.ok(item.hint.length > 10);
  }

  const natural = [
    'INT. KITCHEN - MORNING',
    'MAYA: Coffee is cold.',
    'ARJUN: You left twenty minutes ago.',
  ].join('\n');
  assert.deepEqual(scanDialogueCliches(natural), []);
});

test('naturalDialogueReviewMessages formats system/user messages for any language without inventing plot', () => {
  const sample = 'MAYA: Listen to me carefully.';
  const messages = naturalDialogueReviewMessages(sample, { language: 'Spanish' });
  assert.equal(messages.length, 2);
  assert.equal(messages[0].role, 'system');
  assert.equal(messages[1].role, 'user');
  assert.match(messages[0].content, /Spanish/);
  assert.match(messages[0].content, /subtext/i);
  assert.match(messages[0].content, /Do NOT invent new plot events/i);
  assert.match(messages[1].content, /Listen to me carefully/);

  const defaultLang = naturalDialogueReviewMessages(sample);
  assert.match(defaultLang[0].content, /English/);
});

test('StoryToolsPanel.jsx compiles cleanly and follows Studio UI conventions', async () => {
  const panelPath = path.join(ROOT, 'src', 'StoryToolsPanel.jsx');
  const source = readFileSync(panelPath, 'utf8');

  const tr = await transform(source, {
    loader: 'jsx',
    jsx: 'automatic',
    format: 'esm',
    target: 'es2022',
    sourcefile: 'src/StoryToolsPanel.jsx',
  });
  assert.equal(tr.warnings.length, 0);
  assert.match(tr.code, /(?:export\s+default\s+|\bas\s+default\b)/);

  const bd = await build({
    entryPoints: [panelPath],
    bundle: true,
    write: false,
    format: 'esm',
    jsx: 'automatic',
    external: ['react', 'react/jsx-runtime'],
    logLevel: 'silent',
  });
  assert.equal(bd.errors.length, 0);
  assert.equal(bd.warnings.length, 0);

  const iconSource = readFileSync(path.join(ROOT, 'src', 'LineIcon.jsx'), 'utf8');
  for (const match of source.matchAll(/<LineIcon\s+name=['"]([A-Za-z0-9_]+)['"]/g)) {
    assert.match(iconSource, new RegExp(`\\b${match[1]}\\s*:`), `Unknown LineIcon: ${match[1]}`);
  }

  const selectTags = source.match(/<select\b[\s\S]*?>/g) || [];
  for (const tag of selectTags) {
    assert.doesNotMatch(tag, /\bbackground\s*:/);
  }
  assert.ok(source.includes('story-tools-panel'));
  assert.match(source, /var\(--st-/);
  assert.doesNotMatch(source, /dangerouslySetInnerHTML|\beval\s*\(|https?:\/\//i);
});
