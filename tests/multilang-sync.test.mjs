import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  LANG_CODE_RE,
  MULTILANG_DEFAULTS,
  assertValidLanguageCode,
  buildLanguagesMarkdown,
  buildMayaJobsText,
  buildPostMarkdown,
  buildRouteAPlan,
  buildSrt,
  computeEnglishWindows,
  evaluateLineAlignment,
  extractEnglishSpans,
  formatDigitsForSubtitles,
  formatSrtTimestamp,
  isShortFunctionWord,
  normalizeTranslatedLines,
  pickBestTake,
  resolveLanguageMeta,
  syncMultilangLines,
  verifyMultilangTrack,
} from '../src/multilang-sync.mjs';
import {
  MULTILANG_MCP_TOOLS,
  buildStageEnv,
  buildMultilangTracks,
  createMultilangMcpHandlers,
  measureAudioLoudness,
  mixDuckedTrackTwoPass,
  probeMediaInfo,
  resolveFfmpeg,
  resolveMultilangToolPaths,
  verifyMultilangTracks,
} from '../electron/multilang-runner.mjs';

const execFileAsync = promisify(execFile);

const SAMPLE_EN_TIMINGS = {
  short: 'sample-octopus',
  duration_s: 18.2,
  lines: [
    { line: 's01', text: 'This animal has three hearts and blue blood.', start: 0.3, end: 4.1, mood_clip: 'calm' },
    { line: 's02', text: 'Meet the octopus.', start: 5.2, end: 8.0, mood_clip: 'calm' },
    { line: 's03', text: 'The moment it swims, its main heart stops beating.', start: 9.1, end: 13.5, mood_clip: 'tense' },
    { line: 's04', text: 'Subscribe for more true stories.', start: 14.8, end: 17.2, mood_clip: 'calm' },
  ],
};

test('extractEnglishSpans supports Short timings.json, Studio narration segments, and Studio Cut lanes', () => {
  const fromShort = extractEnglishSpans(SAMPLE_EN_TIMINGS);
  assert.equal(fromShort.sourceKind, 'timings-lines');
  assert.equal(fromShort.spans.length, 4);
  assert.equal(fromShort.spans[2].mood, 'tense');
  assert.equal(fromShort.spans[0].start, 0.3);

  const fromStudioNarration = extractEnglishSpans({
    version: 1,
    totalSeconds: 11.4,
    segments: [
      { index: 0, text: 'First sentence.', start: 0.2, end: 3.0, duration: 2.8, mood: 'calm' },
      { index: 1, text: 'Second sentence.', start: 4.0, end: 7.5, duration: 3.5, mood: 'tense' },
    ],
  });
  assert.equal(fromStudioNarration.sourceKind, 'narration-segments');
  assert.equal(fromStudioNarration.spans.length, 2);
  assert.equal(fromStudioNarration.spans[1].line, 's02');
  assert.equal(fromStudioNarration.spans[1].mood, 'tense');

  const fromCut = extractEnglishSpans({
    name: 'my-cut',
    lanes: [
      { id: 'video', kind: 'video', items: [{ id: 'v1', start: 0, length: 12 }] },
      {
        id: 'dialogue',
        kind: 'sound',
        items: [
          { id: 'd2', start: 5.0, length: 3.0, text: 'Line two' },
          { id: 'd1', start: 0.5, length: 3.2, text: 'Line one' },
        ],
      },
    ],
  });
  assert.equal(fromCut.sourceKind, 'cut-lanes');
  assert.equal(fromCut.spans.length, 2);
  assert.equal(fromCut.spans[0].line, 'd1');
  assert.equal(fromCut.spans[1].start, 5.0);
  assert.equal(fromCut.totalDuration, 12);
});

test('1:1 line-count mismatch throws clear error naming expected and actual counts', () => {
  assert.throws(
    () => syncMultilangLines({
      english: SAMPLE_EN_TIMINGS,
      translated: ['లైన్ 1', 'లైన్ 2', 'లైన్ 3'],
      lang: 'te',
    }),
    /Line count mismatch for language "te": expected 4 lines to match English timings, but received 3/i,
  );

  assert.throws(
    () => normalizeTranslatedLines(['a', 'b', 'c', 'd', 'e'], SAMPLE_EN_TIMINGS, { lang: 'hi' }),
    /expected 4 lines.*received 5/i,
  );
});

test('syncMultilangLines enforces non-overlap (start >= prev_end + 0.25) and clamps atempo <= 1.15', () => {
  const plan = syncMultilangLines({
    english: SAMPLE_EN_TIMINGS,
    translated: [
      // Huge line: window is 5.2 - 0.15 - 0.3 = 4.75 s; raw 7.0 s -> clamped to 1.15x => 6.087 s (runs past s02's English start 5.2!)
      { text: 'ఒకటో లైన్ చాలా పొడవుగా ఉంది.', duration: 7.0 },
      // Moderate overrun: window 9.1 - 0.15 - 5.2 = 3.75 s; raw 4.0 s -> atempo 1.0667 <= 1.15; must still start >= prev_end + 0.25!
      { text: 'రెండో లైన్.', duration: 4.0 },
      // Fits comfortably inside its English window
      { text: 'మూడో లైన్.', duration: 3.0 },
      // Fits comfortably
      { text: 'సబ్‌స్క్రైబ్ చేయండి.', duration: 2.0 },
    ],
    videoDuration: 21.0,
    lang: 'te',
  });

  assert.equal(plan.lineCount, 4);
  assert.equal(plan.lines[0].atempo, 1.15, 'line 0 atempo must clamp at 1.15');
  assert.ok(plan.lines[1].atempo > 1.0 && plan.lines[1].atempo <= 1.15, 'line 1 should gently speed up within 1.15');
  assert.equal(plan.lines[2].atempo, 1.0, 'line 2 fits naturally without speedup');
  assert.ok(plan.maxAtempo <= MULTILANG_DEFAULTS.maxAtempo);

  // Check strict non-overlap gap >= 0.25 s for EVERY line i > 0
  for (let i = 1; i < plan.lines.length; i += 1) {
    const gap = plan.lines[i].start - plan.lines[i - 1].end;
    assert.ok(
      gap >= MULTILANG_DEFAULTS.minGapSec - 0.002,
      `Line ${i} gap ${gap.toFixed(3)}s violated >= 0.25s rule (start=${plan.lines[i].start}, prev_end=${plan.lines[i - 1].end})`,
    );
  }
  // Specifically line 1 was pushed past line 0's end + 0.25 (even though English s02 started at 5.2)
  assert.ok(plan.lines[1].start >= plan.lines[0].end + 0.25 - 0.002);
  assert.equal(plan.lines[1].shifted, true);
});

test('alignment evaluator avoids false-positive retries on 1-syllable function words when word_match >= 70 and ctc_match >= 75', () => {
  // Exact Test 28 Nov Hindi s02_2024 case: min_word=1.9% on "है।", word_match=72.8%, ctc_match=78.1%
  const hindiShortWord = evaluateLineAlignment({
    lang: 'hi',
    word_match: 72.8,
    ctc_match: 78.1,
    min_word: 1.9,
    words: [
      ['यह', 0.0, 0.2, 0.72],
      ['ऑक्टोपस', 0.22, 0.85, 0.91],
      ['है।', 0.86, 0.98, 0.019],
    ],
  });
  assert.equal(hindiShortWord.pass, true);
  assert.equal(hindiShortWord.retryRecommended, false);
  assert.equal(hindiShortWord.minWordExcused, true);
  assert.deepEqual(hindiShortWord.excusedWords, ['है।']);

  // Telugu 1-syllable particle excused when thresholds hold
  const teluguShortWord = evaluateLineAlignment({
    lang: 'te',
    word_match: 74.0,
    ctc_match: 79.0,
    min_word: 4.5,
    words: [
      ['ఒక', 0.0, 0.14, 0.045],
      ['సముద్ర', 0.15, 0.65, 0.88],
      ['జీవి', 0.66, 1.05, 0.92],
    ],
  });
  assert.equal(teluguShortWord.pass, true);
  assert.equal(teluguShortWord.minWordExcused, true);

  // Summary-only payload without per-word breakdown still honors >= 70 & >= 75 guard
  const summaryOnly = evaluateLineAlignment({ word_match: 71.0, ctc_match: 76.0, min_word: 2.0 });
  assert.equal(summaryOnly.pass, true);
  assert.equal(summaryOnly.minWordExcused, true);

  // Boundary check: word_match < 70 or ctc_match < 75 does NOT bypass min_word
  assert.equal(evaluateLineAlignment({ word_match: 69.5, ctc_match: 80.0, min_word: 2.0 }).pass, false);
  assert.equal(evaluateLineAlignment({ word_match: 75.0, ctc_match: 74.5, min_word: 2.0 }).pass, false);

  // Genuine weak multi-syllable content word MUST still fail even if word_match >= 70 and ctc_match >= 75
  const weakContent = evaluateLineAlignment({
    lang: 'hi',
    word_match: 76.0,
    ctc_match: 81.0,
    min_word: 3.0,
    words: [
      ['यह', 0.0, 0.2, 0.95],
      ['ऑक्टोपस', 0.22, 0.85, 0.03],
      ['समुद्र', 0.86, 1.4, 0.94],
      ['में', 1.42, 1.6, 0.96],
      ['रहता', 1.62, 2.0, 0.92],
    ],
  });
  assert.equal(weakContent.pass, false);
  assert.equal(weakContent.retryRecommended, true);
  assert.deepEqual(weakContent.weakContentWords, ['ऑक्टोपस']);
  assert.equal(isShortFunctionWord('है।', 'hi'), true);
  assert.equal(isShortFunctionWord('ऑक्टोपस', 'hi'), false);

  // pickBestTake selects passing take that fits English window with highest similarity
  const best = pickBestTake(
    [
      { key: 's02_1234', word_match: 82, ctc_match: 84, min_word: 45, dur: 4.9, sim: 0.88 },
      { key: 's02_7', word_match: 80, ctc_match: 83, min_word: 40, dur: 3.1, sim: 0.81 },
      { key: 's02_42', word_match: 81, ctc_match: 82, min_word: 42, dur: 3.2, sim: 0.85 },
    ],
    { enWindowSec: 3.4, lang: 'hi' },
  );
  assert.equal(best.candidate.key, 's02_42');
});

test('pure builders generate SRT (with digit map), LANGUAGES.md, POST-<lang>.md, Route-A plan, and safe jobs text', () => {
  assert.equal(formatSrtTimestamp(0), '00:00:00,000');
  assert.equal(formatSrtTimestamp(65.432), '00:01:05,432');

  const formattedTe = formatDigitsForSubtitles('పంతొమ్మిది వందల పదిహేను లో ఇరవై ఎనిమిది మంది.', 'te');
  assert.equal(formattedTe, '1915 లో 28 మంది.');

  const srt = buildSrt(
    [
      { start: 0.3, end: 2.1, text: 'सिक्स हंड्रेड सिक्सटी नाइन बच्चे बचे।' },
      { start: 2.35, end: 4.0, text: 'दूसरी लाइन सौ साल बाद।' },
    ],
    { lang: 'hi', digitMap: { 'सौ साल': '100 साल' } },
  );
  assert.match(srt, /^1\n00:00:00,300 --> 00:00:02,300\n669 बच्चे बचे।\n\n2\n00:00:02,350 --> 00:00:04,200\nदूसरी लाइन 100 साल बाद।\n$/);

  const langMd = buildLanguagesMarkdown({
    slug: '37-octopus-hearts',
    languages: [
      { lang: 'te', title: 'మూడు గుండెల ఆక్టోపస్', description: 'తెలుగు వివరణ', cta: 'సబ్‌స్క్రైబ్ చేయండి.', hashtags: '#సైన్స్ #Shorts' },
      { lang: 'hi', title: 'तीन दिल वाला ऑक्टोपस', description: 'हिंदी विवरण', cta: 'सब्सक्राइब करें।', hashtags: '#साइंस #Shorts' },
    ],
  });
  assert.match(langMd, /# 37-octopus-hearts: Telugu and Hindi/);
  assert.match(langMd, /## Telugu[\s\S]*\*\*Title:\*\* మూడు గుండెల ఆక్టోపస్/);
  assert.match(langMd, /## Hindi[\s\S]*\*\*Title:\*\* तीन दिल वाला ऑक्टोपस/);
  assert.match(langMd, /Nothing posted yet\./);

  const postMd = buildPostMarkdown({
    slug: '37-octopus-hearts',
    lang: 'te',
    title: 'మూడు గుండెల ఆక్టోపస్',
    description: 'తెలుగు వివరణ',
  });
  assert.match(postMd, /# 37-octopus-hearts: Telugu/);
  assert.match(postMd, /`languages\/te\.wav`/);
  assert.match(postMd, /`languages\/te\.srt`/);
  assert.match(postMd, /Nothing has been posted yet\./);

  const jobsTxt = buildMayaJobsText({
    slug: '37-octopus-hearts-te',
    voice: 'S12',
    lang: 'te',
    lines: [{ text: 'మూడు గుండెలు.', say: 'మూడు గుండెలు.', mood: 'calm' }],
  });
  assert.ok(jobsTxt.startsWith('# '), 'jobs.txt must begin with a comment so line-1 == block is never skipped');
  assert.ok(jobsTxt.includes('\n== 37-octopus-hearts-te | S12 | slow | te\n'));

  const plan = buildRouteAPlan({
    lines: [{ line: 's01', text: 'హలో', say: 'హలో', mood: 'calm' }],
    lang: 'te',
    gender: 'm',
    narratorRefWav: '/tmp/s12.wav',
  });
  assert.equal(plan.defaultActor, 'Sreekar');
  assert.equal(plan.items.length, 3);
  assert.equal(computeEnglishWindows(SAMPLE_EN_TIMINGS).s01, 4.75);
});

test('verifyMultilangTrack detects overlaps, 0.07s single-pass drift, atempo > 1.15, LUFS/TP out-of-spec', () => {
  const clean = verifyMultilangTrack({
    lang: 'te',
    timingLines: [
      { line: 's01', start: 0.3, end: 3.1, atempo: 1.0 },
      { line: 's02', start: 3.4, end: 6.2, atempo: 1.12 },
    ],
    videoDuration: 10.0,
    audioDuration: 10.0,
    lufs: -14.1,
    truePeak: -1.8,
  });
  assert.equal(clean.ok, true);
  assert.deepEqual(clean.issues, []);

  const bad = verifyMultilangTrack({
    lang: 'hi',
    timingLines: [
      { line: 's01', start: 0.3, end: 4.5, atempo: 1.22 },
      { line: 's02', start: 4.1, end: 7.0, atempo: 1.0 },
    ],
    videoDuration: 10.0,
    audioDuration: 9.93, // 0.07s single-pass loudnorm drift must FAIL
    lufs: -12.8,
    truePeak: -0.4,
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.checks.noOverlap, false);
  assert.equal(bad.checks.atempoOk, false);
  assert.equal(bad.checks.durationParityOk, false);
  assert.equal(bad.checks.lufsOk, false);
  assert.equal(bad.checks.truePeakOk, false);
  assert.equal(bad.metrics.overlapCount, 1);
  assert.equal(bad.metrics.durationDelta, -0.07);
});

test('buildStageEnv isolates HF_HOME for Maya/mimi from alignerModelDir and clears CUDA_VISIBLE_DEVICES', () => {
  const mayaCache = path.join(os.tmpdir(), 'mock-voice-models', 'hf');
  const alignerDir = path.join(os.tmpdir(), 'mock-align-models', 'hf');

  const pollutedParentEnv = {
    PATH: 'mock',
    CUDA_VISIBLE_DEVICES: '-1',
    HF_HOME: alignerDir,
  };

  const mayaEnv = buildStageEnv('maya', {
    baseEnv: pollutedParentEnv,
    mayaHfHome: mayaCache,
    alignerModelDir: alignerDir,
  });
  assert.equal(mayaEnv.HF_HOME, mayaCache);
  assert.equal(mayaEnv.HF_HUB_OFFLINE, '1');
  assert.equal(mayaEnv.CUDA_VISIBLE_DEVICES, undefined);
  assert.equal(mayaEnv.MULTILANG_ALIGNER_DIR, undefined);

  // Even when mayaHfHome is omitted, an alignerDir in baseEnv.HF_HOME must be stripped for Maya
  const mayaNoExplicit = buildStageEnv('maya', {
    baseEnv: pollutedParentEnv,
    mayaHfHome: '',
    alignerModelDir: alignerDir,
  });
  assert.equal(mayaNoExplicit.HF_HOME, undefined);

  // Misconfiguration pointing mayaHfHome and alignerModelDir to the same folder throws clearly
  assert.throws(
    () => buildStageEnv('maya', { mayaHfHome: alignerDir, alignerModelDir: alignerDir }),
    /separate directories/i,
  );

  // Aligner stage gets its own directory without mutating parent env or mayaCache
  const alignEnv = buildStageEnv('align', {
    baseEnv: pollutedParentEnv,
    mayaHfHome: mayaCache,
    alignerModelDir: alignerDir,
  });
  assert.equal(alignEnv.MULTILANG_ALIGNER_DIR, alignerDir);
  assert.equal(alignEnv.HF_HOME, alignerDir);
  assert.equal(alignEnv.CUDA_VISIBLE_DEVICES, undefined);
  assert.equal(pollutedParentEnv.CUDA_VISIBLE_DEVICES, '-1', 'must never mutate parent env');
});

test('resolveMultilangToolPaths uses configurable roots with zero hardcoded personal drive paths in production modules', async () => {
  const mockRoot = path.join(os.tmpdir(), 'mock-studio-drive');
  const mayaPy = path.join(mockRoot, 'AI-Voice', 'maya2', '.venv', 'Scripts', 'python.exe');
  const mayaModel = path.join(mockRoot, 'AI-Models', 'Maya2-Native');
  const mayaHf = path.join(mockRoot, 'AI-Models', 'hf');
  const alignRoot = path.join(mockRoot, 'AI-Models', 'align', 'hf');
  const hiSnapDir = path.join(alignRoot, 'hub', 'models--theainerd--Wav2Vec2-large-xlsr-hindi', 'snapshots');

  const existing = new Set([
    mayaPy,
    mayaModel,
    path.join(mayaModel, 'maya3_config.json'),
    path.join(mayaModel, 'model.safetensors.index.json'),
    mayaHf,
    alignRoot,
    hiSnapDir,
  ].map((p) => path.resolve(p).toLowerCase()));

  const resolved = resolveMultilangToolPaths({
    roots: [mockRoot],
    exists: (p) => existing.has(path.resolve(String(p)).toLowerCase()),
    list: (p) => (path.resolve(String(p)).toLowerCase() === path.resolve(hiSnapDir).toLowerCase() ? ['snap-hi-1'] : []),
  });

  assert.equal(path.resolve(resolved.mayaPython).toLowerCase(), path.resolve(mayaPy).toLowerCase());
  assert.equal(path.resolve(resolved.mayaModelDir).toLowerCase(), path.resolve(mayaModel).toLowerCase());
  assert.equal(path.resolve(resolved.mayaHfHome).toLowerCase(), path.resolve(mayaHf).toLowerCase());
  assert.equal(path.resolve(resolved.alignerModelDir).toLowerCase(), path.resolve(alignRoot).toLowerCase());
  assert.ok(resolved.alignerModels.hi.endsWith('snap-hi-1'));

  // Static guard: ZERO hardcoded D:\ or F:\ or user profile paths in either production file
  const syncSrc = await readFile(path.resolve(import.meta.dirname, '..', 'src', 'multilang-sync.mjs'), 'utf8');
  const runnerSrc = await readFile(path.resolve(import.meta.dirname, '..', 'electron', 'multilang-runner.mjs'), 'utf8');
  for (const [label, src] of [['src/multilang-sync.mjs', syncSrc], ['electron/multilang-runner.mjs', runnerSrc]]) {
    assert.equal(/(?:^|[\s'"`(\[])[A-Za-z]:\\/.test(src), false, `${label} must contain zero hardcoded Windows drive paths`);
    assert.equal(/Users\\navee|AI-Video\\shorts/i.test(src), false, `${label} must contain zero user-specific paths`);
  }
});

test('MCP tool descriptors and handlers expose cut_multilang_build and cut_multilang_verify', () => {
  const names = MULTILANG_MCP_TOOLS.map((t) => t.name);
  assert.deepEqual(names, ['cut_multilang_build', 'cut_multilang_verify']);
  for (const tool of MULTILANG_MCP_TOOLS) {
    assert.ok(tool.description.length > 20);
    assert.equal(tool.inputSchema.type, 'object');
    assert.equal(typeof tool.inputSchema.properties, 'object');
  }
  const handlers = createMultilangMcpHandlers({});
  assert.equal(typeof handlers.cut_multilang_build, 'function');
  assert.equal(typeof handlers.cut_multilang_verify, 'function');
});

test('single-GPU mutex serializes concurrent Route-A builds without overlapping GPU stages', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'studio-ml-mutex-'));
  try {
    const ff = await resolveFfmpeg();
    // Create one tiny synthetic WAV to copy into mock align output
    const seedWav = path.join(dir, 'seed.wav');
    await execFileAsync(ff, [
      '-hide_banner', '-v', 'error', '-y',
      '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=1.2',
      '-c:a', 'pcm_s24le', seedWav,
    ]);

    let activeGpu = 0;
    let maxConcurrentGpu = 0;
    const makeRunners = () => ({
      maya: async () => {
        activeGpu += 1;
        maxConcurrentGpu = Math.max(maxConcurrentGpu, activeGpu);
        await new Promise((r) => setTimeout(r, 40));
        activeGpu -= 1;
      },
      vc: async () => {
        activeGpu += 1;
        maxConcurrentGpu = Math.max(maxConcurrentGpu, activeGpu);
        await new Promise((r) => setTimeout(r, 40));
        activeGpu -= 1;
      },
      align: async (spec) => {
        activeGpu += 1;
        maxConcurrentGpu = Math.max(maxConcurrentGpu, activeGpu);
        await new Promise((r) => setTimeout(r, 40));
        activeGpu -= 1;
        return Object.fromEntries(spec.items.map((it) => [it.key, {
          key: it.key,
          line: it.line,
          dur: 1.2,
          word_match: 88,
          ctc_match: 90,
          min_word: 60,
          score: 88.7,
          sim: 0.85,
          audioPath: seedWav,
        }]));
      },
    });

    const tinyEn = {
      short: 'mutex-test',
      lines: [{ line: 's01', text: 'Hello world.', start: 0.3, end: 1.6 }],
    };

    const [r1, r2] = await Promise.all([
      buildMultilangTracks({
        projectDir: path.join(dir, 'p1'),
        englishTimings: tinyEn,
        videoDuration: 4.0,
        narrator: { calm: seedWav, gender: 'f' },
        languages: [{ lang: 'te', lines: ['హలో'] }],
        runners: makeRunners(),
        seeds: [1234],
        retrySeeds: [],
      }),
      buildMultilangTracks({
        projectDir: path.join(dir, 'p2'),
        englishTimings: tinyEn,
        videoDuration: 4.0,
        narrator: { calm: seedWav, gender: 'm' },
        languages: [{ lang: 'hi', lines: ['नमस्ते'] }],
        runners: makeRunners(),
        seeds: [1234],
        retrySeeds: [],
      }),
    ]);

    assert.equal(maxConcurrentGpu, 1, 'GPU stages must strictly serialize under the single-GPU mutex');
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('real FFmpeg synthetic-WAV end-to-end: two-pass -14 LUFS, TP <= -1.0 dBTP, exact duration parity & full exports', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'studio-ml-e2e-'));
  try {
    const ff = await resolveFfmpeg();
    const targetDuration = 12.0;

    // 1. Synthesize 3 speech-like narration WAVs (harmonic tones with gentle envelopes), music bed WAV, and 12.0s MP4
    const line1Wav = path.join(dir, 's01.wav');
    const line2Wav = path.join(dir, 's02.wav');
    const line3Wav = path.join(dir, 's03.wav');
    const musicWav = path.join(dir, 'master.wav');
    const videoMp4 = path.join(dir, 'short.mp4');

    await Promise.all([
      execFileAsync(ff, [
        '-hide_banner', '-v', 'error', '-y',
        '-f', 'lavfi', '-i', 'aevalsrc=0.28*sin(2*PI*220*t)+0.14*sin(2*PI*440*t):s=48000:d=2.4',
        '-af', 'afade=t=in:st=0:d=0.05,afade=t=out:st=2.35:d=0.05',
        '-c:a', 'pcm_s24le', line1Wav,
      ]),
      execFileAsync(ff, [
        '-hide_banner', '-v', 'error', '-y',
        '-f', 'lavfi', '-i', 'aevalsrc=0.30*sin(2*PI*260*t)+0.12*sin(2*PI*520*t):s=48000:d=3.6',
        '-af', 'afade=t=in:st=0:d=0.05,afade=t=out:st=3.55:d=0.05',
        '-c:a', 'pcm_s24le', line2Wav,
      ]),
      execFileAsync(ff, [
        '-hide_banner', '-v', 'error', '-y',
        '-f', 'lavfi', '-i', 'aevalsrc=0.26*sin(2*PI*196*t)+0.13*sin(2*PI*392*t):s=48000:d=2.0',
        '-af', 'afade=t=in:st=0:d=0.05,afade=t=out:st=1.95:d=0.05',
        '-c:a', 'pcm_s24le', line3Wav,
      ]),
      execFileAsync(ff, [
        '-hide_banner', '-v', 'error', '-y',
        '-f', 'lavfi', '-i', `aevalsrc=0.18*sin(2*PI*110*t)+0.10*sin(2*PI*165*t)|0.18*sin(2*PI*110*t)+0.10*sin(2*PI*220*t):s=48000:d=${targetDuration}`,
        '-c:a', 'pcm_s24le', musicWav,
      ]),
      execFileAsync(ff, [
        '-hide_banner', '-v', 'error', '-y',
        '-f', 'lavfi', '-i', `color=c=#111827:s=320x180:r=30:d=${targetDuration}`,
        '-f', 'lavfi', '-i', `anullsrc=r=48000:cl=stereo:d=${targetDuration}`,
        '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '128k', '-shortest',
        videoMp4,
      ]),
    ]);

    const enTimings = {
      short: 'synthetic-e2e',
      duration_s: targetDuration,
      lines: [
        { line: 's01', text: 'First beat.', start: 0.3, end: 2.5 },
        // Line 2 raw WAV is 3.6 s vs window 6.6 - 0.15 - 3.3 = 3.15 s -> tests atempo <= 1.15 + non-overlap!
        { line: 's02', text: 'Second longer beat.', start: 3.3, end: 5.9 },
        { line: 's03', text: 'Subscribe for more true stories.', start: 6.8, end: 8.6 },
      ],
    };

    const projectDir = path.join(dir, 'project');
    const handlers = createMultilangMcpHandlers({ filmRoot: () => projectDir });
    const built = await handlers.cut_multilang_build({
      slug: 'synthetic-e2e',
      englishTimings: enTimings,
      videoPath: videoMp4,
      musicPath: musicWav,
      languages: [
        {
          lang: 'te',
          title: 'పరీక్ష కథ 1915',
          description: 'సింథటిక్ పరీక్ష.',
          cta: 'సబ్‌స్క్రైబ్ చేయండి.',
          hashtags: '#సైన్స్ #Shorts',
          lines: [
            'మొదటి లైన్ పంతొమ్మిది వందల పదిహేను.',
            'రెండో లైన్ కాస్త పొడవుగా ఉంది.',
            'సబ్‌స్క్రైబ్ చేయండి.',
          ],
          prebuiltLineWavs: [line1Wav, line2Wav, line3Wav],
        },
      ],
    });

    assert.equal(built.ok, true, `Build failed verification: ${JSON.stringify(built.tracks[0]?.verification?.issues)}`);
    const te = built.tracks[0];
    assert.equal(te.mix.twoPass, true, 'must run two-pass loudnorm');
    assert.equal(te.mix.hasMusic, true);

    // Direct independent measurement of te.wav via FFmpeg
    const probedVideo = await probeMediaInfo(videoMp4, { ffmpeg: ff });
    const probedWav = await probeMediaInfo(te.files.wav, { ffmpeg: ff });
    const loud = await measureAudioLoudness(te.files.wav, { ffmpeg: ff });

    assert.ok(
      Math.abs(probedWav.duration - probedVideo.duration) <= 0.015,
      `Expected exact video duration parity (<= 0.015s), got wav=${probedWav.duration}s vs video=${probedVideo.duration}s`,
    );
    assert.ok(
      loud.lufs !== null && Math.abs(loud.lufs - (-14.0)) <= 0.5,
      `Expected -14.0 ± 0.5 LUFS, got ${loud.lufs} LUFS`,
    );
    assert.ok(
      loud.truePeak !== null && loud.truePeak <= -1.0,
      `Expected True Peak <= -1.0 dBTP, got ${loud.truePeak} dBTP`,
    );

    // Verify all required deliverables exist and are non-empty
    for (const filePath of [
      te.files.wav,
      te.files.mp3,
      te.files.srt,
      te.files.timingJson,
      te.files.previewMp4,
      te.files.postMd,
      built.languagesMd,
    ]) {
      const st = await stat(filePath);
      assert.ok(st.size > 0, `Expected non-empty deliverable: ${filePath}`);
    }

    const srtContent = await readFile(te.files.srt, 'utf8');
    assert.ok(srtContent.includes('1915'), 'SRT should format spelled Telugu year as digits');

    // Verify 3-decimal millisecond precision in <lang>-timing.json so 0.25 s gap never rounds down
    const savedTiming = JSON.parse(await readFile(te.files.timingJson, 'utf8'));
    for (let i = 1; i < savedTiming.length; i += 1) {
      assert.ok(
        savedTiming[i].start - savedTiming[i - 1].end >= 0.249,
        `Saved timing JSON gap ${savedTiming[i].start - savedTiming[i - 1].end} must preserve >= 0.25s`,
      );
    }

    // Run independent MCP verify tool
    const verified = await handlers.cut_multilang_verify({
      projectDir,
      videoPath: videoMp4,
    });
    assert.equal(verified.ok, true, `Verify issues: ${JSON.stringify(verified.tracks[0]?.report?.issues)}`);
    assert.equal(verified.languagesMdExists, true);
    assert.equal(verified.tracks.length, 1);
    assert.equal(verified.tracks[0].report.checks.durationParityOk, true);
    assert.equal(verified.tracks[0].report.checks.lufsOk, true);
    assert.equal(verified.tracks[0].report.checks.truePeakOk, true);
    assert.equal(verified.tracks[0].report.checks.noOverlap, true);
    assert.equal(verified.tracks[0].report.checks.atempoOk, true);

    // Also verify mixDuckedTrackTwoPass directly on narration-only (no music)
    const soloOut = path.join(dir, 'solo.wav');
    const soloMix = await mixDuckedTrackTwoPass({
      narrationWav: line2Wav,
      outWav: soloOut,
      durationSec: 4.0,
      ffmpeg: ff,
    });
    assert.ok(Math.abs(soloMix.duration - 4.0) <= 0.015);
    assert.ok(Math.abs(soloMix.lufs - (-14.0)) <= 0.5);
    assert.ok(soloMix.truePeak <= -1.0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('language code validation blocks path traversal and runner avoids Python -I flag', async () => {
  assert.equal(assertValidLanguageCode('te'), 'te');
  assert.equal(assertValidLanguageCode('EN-US'), 'en-us');
  assert.equal(LANG_CODE_RE.test('zh-hant'), true);

  for (const bad of ['', '../escape', 'te/../../x', '..\\evil', 'hi.wav', '123', 'te hi']) {
    assert.throws(() => assertValidLanguageCode(bad), /Invalid language code/i, `must reject "${bad}"`);
    assert.throws(() => resolveLanguageMeta(bad), /Invalid language code/i, `resolveLanguageMeta must reject "${bad}"`);
  }

  const dir = await mkdtemp(path.join(os.tmpdir(), 'studio-ml-lang-guard-'));
  try {
    await assert.rejects(
      () => buildMultilangTracks({
        projectDir: dir,
        englishTimings: SAMPLE_EN_TIMINGS,
        languages: [{ lang: '../escape', lines: ['a', 'b', 'c', 'd'] }],
      }),
      /Invalid language code/i,
    );
    await assert.rejects(
      () => verifyMultilangTracks({ languagesDir: dir, langs: ['../escape'] }),
      /Invalid language code/i,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }

  const runnerSrc = await readFile(path.resolve(import.meta.dirname, '..', 'electron', 'multilang-runner.mjs'), 'utf8');
  assert.equal(/\['-I',/.test(runnerSrc), false, 'Python workers must use -B (not -I) so PYTHONIOENCODING/PYTHONPATH remain intact');
  assert.ok(runnerSrc.includes('sys.stdout.reconfigure(encoding="utf-8")'));
});
