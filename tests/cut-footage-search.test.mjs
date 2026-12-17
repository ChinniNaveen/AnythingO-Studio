// Studio Cut Stage 3 (0.6.290): Searchable Footage Bin & cut_search_footage MCP unit tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withTempDir } from './helpers/temp-dir.mjs';
import {
  FOOTAGE_SEARCH_KINDS,
  buildEntriesFromBoard,
  buildEntriesFromMediaFiles,
  buildEntriesFromSubtitles,
  buildEntriesFromTimings,
  formatHitRange,
  parseSrtVtt,
  searchFootageIndex,
  splitHighlightSegments,
} from '../src/cut-footage-search.mjs';
import {
  FOOTAGE_INDEX_FILE,
  buildProjectFootageIndex,
  readCachedFootageIndex,
  saveFootageTags,
  sidecarPathsFor,
} from '../electron/cut-footage-index.mjs';
import { createCutTools } from '../electron/cut-tools.mjs';
import { CUT_TOOLS } from '../integrations/agent-plugin/server/tools.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---------------------------------------------------------------------------
// 1. parseSrtVtt
// ---------------------------------------------------------------------------

test('parseSrtVtt parses .srt comma timestamps, BOM, CRLF, HTML/ASS tags, and skips malformed cues', () => {
  const srt = [
    '\uFEFF1',
    '00:00:01,500 --> 00:00:04,200',
    '<i>When the storm hit</i>',
    'the <b>bridge</b> went dark.',
    '',
    '2',
    '00:01:05,050 --> 00:01:08,750',
    '{\\an8}Hold the lantern steady!',
    '',
    '3',
    'not-a-timestamp --> 00:01:10,000',
    'Should be skipped (bad start).',
    '',
    '4',
    '00:01:15,000 --> 00:01:12,000',
    'Should be skipped (end before start).',
    '',
    '5',
    '00:01:20,000 --> 00:01:20,000',
    'Should be skipped (zero duration).',
    '',
    '6',
    '00:01:25,000 --> 00:01:27,000',
    '<i>   </i>',
    '',
    'just stray text without arrow',
  ].join('\r\n');

  const cues = parseSrtVtt(srt);
  assert.deepEqual(cues, [
    { start: 1.5, end: 4.2, text: 'When the storm hit the bridge went dark.' },
    { start: 65.05, end: 68.75, text: 'Hold the lantern steady!' },
  ]);
  assert.deepEqual(parseSrtVtt(''), []);
  assert.deepEqual(parseSrtVtt('   \n\n  '), []);
});

test('parseSrtVtt parses .vtt dot timestamps, short MM:SS.mmm, header/NOTE/STYLE/REGION blocks, and cue settings', () => {
  const vtt = [
    '\uFEFFWEBVTT - Rainy Bridge Cut',
    '',
    'NOTE This comment block should be ignored completely.',
    '00:00.000 --> 00:02.000',
    'Ignored inside NOTE block.',
    '',
    'STYLE',
    '::cue { color: yellow; }',
    '',
    'REGION',
    'id:top width:40%',
    '',
    'intro-cue',
    '00:01.5 --> 00:04.250 align:start position:10% line:90%',
    '<v Asha>Before the <c.loud>lights went out</c>, we waited.',
    '',
    '01:02:03.040 --> 01:02:06.500 size:80%',
    'One hour later at the station.',
  ].join('\n');

  const cues = parseSrtVtt(vtt);
  assert.deepEqual(cues, [
    { start: 1.5, end: 4.25, text: 'Before the lights went out , we waited.' },
    { start: 3723.04, end: 3726.5, text: 'One hour later at the station.' },
  ]);
});

// ---------------------------------------------------------------------------
// 2. buildEntriesFromTimings & word-timestamp window narrowing
// ---------------------------------------------------------------------------

test('buildEntriesFromTimings narrows matched multi-word phrase windows with padding instead of returning full segment', () => {
  const timings = {
    version: 1,
    segments: [
      {
        start: 0,
        end: 14.0,
        text: 'We crossed the empty river road before the lights went out across the valley.',
        words: [
          { word: 'We', start: 0.2, end: 0.5 },
          { word: 'crossed', start: 0.5, end: 1.0 },
          { word: 'the', start: 1.0, end: 1.2 },
          { word: 'empty', start: 1.2, end: 1.8 },
          { word: 'river', start: 1.8, end: 2.3 },
          { word: 'road', start: 2.3, end: 2.8 },
          { word: 'before', start: 3.0, end: 3.5 },
          { word: 'the', start: 3.5, end: 3.7 },
          { word: 'lights', start: 5.4, end: 5.9 },
          { word: 'went', start: 5.9, end: 6.2 },
          { word: 'out,', start: 6.2, end: 6.7 },
          { word: 'across', start: 7.0, end: 7.6 },
          { word: 'the', start: 7.6, end: 7.9 },
          { word: 'valley.', start: 7.9, end: 8.6 },
        ],
      },
      {
        // Segment without explicit text/start/end derives them from cleaned words; negative start/end clamp to >= 0 with end >= start
        words: [
          { word: 'Pre', start: -2.0, end: -0.5 },
          { word: 'Silence', start: 15.0, end: 15.8 },
          { word: 'bad-order', start: 16.5, end: 16.0 }, // skipped: end < start
          { word: 'returned.', start: 15.9, end: 16.6 },
        ],
      },
      null,
      { text: '   ', words: [] },
    ],
  };

  const entries = buildEntriesFromTimings('/film/05-voice/asha-narration.mp3', timings, { shotNumber: '1.1' });
  assert.equal(entries.length, 2);
  assert.equal(entries[0].matchKind, 'dialogue');
  assert.equal(entries[0].mediaKind, 'sound');
  assert.equal(entries[0].shotNumber, '1.1');
  assert.equal(entries[1].text, 'Pre Silence returned.');
  assert.deepEqual(entries[1].words[0], { word: 'Pre', start: 0, end: 0 });
  assert.equal(entries[1].start, 0);
  assert.equal(entries[1].end, 16.6);

  // Contiguous phrase "lights went out": words span 5.4..6.7 -> padded by -0.2 / +0.25 => 5.2..6.95
  const phraseRes = searchFootageIndex(entries, { query: 'lights went out', kind: 'dialogue' });
  assert.equal(phraseRes.hits.length, 1);
  assert.equal(phraseRes.hits[0].start, 5.2);
  assert.equal(phraseRes.hits[0].end, 6.95);
  assert.ok(phraseRes.hits[0].end - phraseRes.hits[0].start < 3, 'window must be narrowed tightly around matched phrase');

  // Early word near start clamps to baseStart (0.2 - 0.2 = 0, never negative)
  const earlyRes = searchFootageIndex(entries, { query: 'We crossed' });
  assert.equal(earlyRes.hits[0].start, 0);
  assert.equal(earlyRes.hits[0].end, 1.25);

  // Non-contiguous multi-term query narrows between first and last matched words
  const nonContigRes = searchFootageIndex(entries, { query: 'river valley' });
  assert.equal(nonContigRes.hits[0].start, 1.6);
  assert.equal(nonContigRes.hits[0].end, 8.85);

  // Also accepts raw segment array directly
  const fromArray = buildEntriesFromTimings('/film/05-voice/line.wav', [{ start: 1, end: 3, text: 'Hello world' }]);
  assert.equal(fromArray.length, 1);
  assert.equal(fromArray[0].source, 'timings');
});

// ---------------------------------------------------------------------------
// 3. buildEntriesFromBoard & buildEntriesFromMediaFiles
// ---------------------------------------------------------------------------

test('buildEntriesFromBoard extracts visual metadata, locations, characters, lighting, dialogue, voice files, and notes', () => {
  const board = {
    scenes: [
      { scene: '1', title: 'Old Iron Bridge', description: 'Midnight drizzle over the river.', note: 'Keep pace moody' },
    ],
    shots: [
      {
        number: '1.1',
        scene: '1',
        picked: '06-video/arrival.mp4',
        duration: 6.5,
        title: 'Bridge Arrival',
        action: 'Asha steps into the mist carrying a brass lantern.',
        location: 'Iron Footbridge',
        characters: ['Asha', 'Rohan'],
        lighting: 'Sodium vapor backlight',
        camera: '35mm anamorphic tracking shot',
        cameraMove: 'slow dolly in',
        emotion: 'tense',
        note: 'Great rim light on coat',
        dialogue: 'Did you hear the train?',
        lines: [
          { speaker: 'Asha', line: 'Wait near the archway.' },
          'Stay out of sight.',
        ],
        audio: ['05-voice/shot-1-1-asha.mp3'],
        voices: [{ file: '05-voice/shot-1-1-rohan.wav' }],
        voiceFiles: ['05-voice/shot-1-1-asha.mp3'], // duplicate should be deduped
      },
      {
        // Primary fallback via takes[0].file
        id: '1.2',
        takes: [{ file: '06-video/lamp-closeup.mp4' }],
        duration: 4,
        stillPrompt: 'Close-up of flickering kerosene lantern glass',
      },
      {
        // UI / cut_film shape where picked is boolean true and path lives in chosen/file (never coerce to "true")
        number: '1.3',
        picked: true,
        chosen: '06-video/harbor-dusk.mp4',
        file: '06-video/harbor-dusk.mp4',
        duration: 5,
        title: 'Harbor Dusk',
      },
    ],
  };

  const entries = buildEntriesFromBoard(board);
  const visual = entries.find((e) => e.file === '06-video/arrival.mp4' && e.matchKind === 'visual');
  const note = entries.find((e) => e.file === '06-video/arrival.mp4' && e.matchKind === 'note');
  const boardDial = entries.find((e) => e.file === '06-video/arrival.mp4' && e.matchKind === 'dialogue');
  const voiceEntries = entries.filter((e) => e.source === 'board-voice');
  const fallbackTake = entries.find((e) => e.file === '06-video/lamp-closeup.mp4');
  const boolPicked = entries.find((e) => e.file === '06-video/harbor-dusk.mp4');

  assert.ok(boolPicked, 'boolean picked: true must resolve to chosen/file, never "true"');
  assert.equal(boolPicked.clipName, 'harbor-dusk.mp4');
  assert.ok(entries.every((e) => e.file !== 'true' && e.clipName !== 'true'));

  assert.ok(visual);
  assert.match(visual.text, /Iron Footbridge/);
  assert.match(visual.text, /Asha/);
  assert.match(visual.text, /Sodium vapor backlight/);
  assert.match(visual.text, /Old Iron Bridge/);
  assert.equal(visual.end, 6.5);

  assert.ok(note);
  assert.match(note.text, /Great rim light on coat/);
  assert.match(note.text, /Keep pace moody/);

  assert.ok(boardDial);
  assert.match(boardDial.text, /Did you hear the train\?/);
  assert.match(boardDial.text, /Asha: "Wait near the archway\."/);
  assert.match(boardDial.text, /Stay out of sight\./);

  assert.equal(voiceEntries.length, 2, 'duplicate voice files should be deduplicated');
  assert.deepEqual(voiceEntries.map((e) => e.file), ['05-voice/shot-1-1-asha.mp3', '05-voice/shot-1-1-rohan.wav']);
  assert.ok(voiceEntries.every((e) => e.matchKind === 'dialogue' && e.mediaKind === 'sound'));

  assert.ok(fallbackTake);
  assert.equal(fallbackTake.shotNumber, '1.2');
  assert.match(fallbackTake.text, /kerosene lantern/);
  assert.deepEqual(buildEntriesFromBoard(null), []);
});

test('buildEntriesFromMediaFiles indexes delimited filenames, cached tags, and cached transcripts (string & timed segments)', () => {
  const videoFile = '/film/media/bridge_rain-wide.01.mp4';
  const voiceFile = '/film/05-voice/monologue_take2.wav';
  const stillFile = '/film/media/city-skyline.png';

  const cachedIndex = {
    version: 1,
    tags: {
      [videoFile.toLowerCase()]: ['establishing', 'wet asphalt', 'neon reflections'],
    },
    transcripts: {
      [voiceFile.toLowerCase()]: [
        {
          start: 0,
          end: 6,
          text: 'The ferry leaves before dawn.',
          words: [
            { word: 'The', start: 0.1, end: 0.3 },
            { word: 'ferry', start: 0.3, end: 0.8 },
            { word: 'leaves', start: 0.8, end: 1.3 },
            { word: 'before', start: 1.3, end: 1.9 },
            { word: 'dawn.', start: 1.9, end: 2.5 },
          ],
        },
      ],
      [videoFile.toLowerCase()]: 'Background radio weather warning',
    },
  };

  const entries = buildEntriesFromMediaFiles(
    [
      { file: videoFile, duration: 8.5, shotNumber: '2.1' },
      voiceFile,
      { file: stillFile, tags: 'aerial dusk' },
    ],
    cachedIndex,
  );

  const fnEntry = entries.find((e) => e.file === videoFile && e.source === 'filename');
  assert.equal(fnEntry.text, 'bridge rain wide 01');
  assert.equal(fnEntry.matchKind, 'visual');
  assert.equal(fnEntry.end, 8.5);

  const tagEntry = entries.find((e) => e.file === videoFile && e.source === 'tags');
  assert.match(tagEntry.text, /wet asphalt/);
  assert.match(tagEntry.text, /neon reflections/);

  const strTranscript = entries.find((e) => e.file === videoFile && e.source === 'cache');
  assert.equal(strTranscript.matchKind, 'dialogue');
  assert.equal(strTranscript.text, 'Background radio weather warning');

  const segTranscript = entries.find((e) => e.file === voiceFile && e.source === 'cache');
  assert.equal(segTranscript.matchKind, 'dialogue');
  assert.equal(segTranscript.words.length, 5);

  const inlineTag = entries.find((e) => e.file === stillFile && e.source === 'tags');
  assert.equal(inlineTag.mediaKind, 'picture');
  assert.equal(inlineTag.text, 'aerial dusk');
});

// ---------------------------------------------------------------------------
// 4. searchFootageIndex ranking, dedup, kind filter, limit clamp, formatHitRange, splitHighlightSegments
// ---------------------------------------------------------------------------

test('searchFootageIndex ranks exact phrase > all terms > single term > prefix > substring', () => {
  const entries = [
    { file: '/f/e-substring.mp4', matchKind: 'visual', source: 'board', start: 0, end: 5, text: 'unbridged canyon vista' },
    { file: '/f/d-prefix.mp4', matchKind: 'visual', source: 'board', start: 0, end: 5, text: 'bridgework spanning the canyon' },
    { file: '/f/c-single.mp4', matchKind: 'visual', source: 'board', start: 0, end: 5, text: 'old stone bridge at noon' },
    { file: '/f/b-all-terms.mp4', matchKind: 'visual', source: 'board', start: 0, end: 5, text: 'stormy night over the old stone bridge' },
    { file: '/f/a-exact-phrase.mp4', matchKind: 'visual', source: 'board', start: 0, end: 5, text: 'walking onto the bridge night after night' },
  ];

  const res = searchFootageIndex(entries, { query: 'bridge night' });
  assert.deepEqual(
    res.hits.map((h) => h.clipName),
    ['a-exact-phrase.mp4', 'b-all-terms.mp4', 'c-single.mp4', 'd-prefix.mp4', 'e-substring.mp4'],
  );
  for (let i = 0; i < res.hits.length - 1; i += 1) {
    assert.ok(res.hits[i].score > res.hits[i + 1].score, `expected strictly descending scores at ${i}`);
  }
});

test('searchFootageIndex deduplicates overlapping windows, filters by kind, and clamps limit to 1..30', () => {
  const entries = [
    // Two overlapping dialogue entries for the same clip (different slash style / case) within 0.75s
    { file: '/Film/Voice.mp3', matchKind: 'dialogue', source: 'timings', start: 2.0, end: 5.0, text: 'the bridge lantern flickers' },
    { file: '\\film\\voice.mp3', matchKind: 'dialogue', source: 'subtitle', start: 2.3, end: 5.2, text: 'the bridge rain flickers' },
    // Distinct later window on the same clip (> 0.75s away) should NOT be deduplicated
    { file: '/Film/Voice.mp3', matchKind: 'dialogue', source: 'timings', start: 10.0, end: 13.0, text: 'back across the bridge again' },
    // Same clip window with different matchKind (visual + note) stays separate from dialogue
    { file: '/Film/Scene.mp4', matchKind: 'visual', source: 'board', start: 0, end: 6, text: 'wide shot of the iron bridge' },
    { file: '/Film/Scene.mp4', matchKind: 'note', source: 'board-note', start: 0, end: 6, text: 'color grade the bridge shadows cooler' },
    { file: '/Film/Scene.mp4', matchKind: 'dialogue', source: 'board-dialogue', start: 0, end: 6, text: 'meet me at the bridge' },
  ];

  const allRes = searchFootageIndex(entries, { query: 'bridge lantern rain', kind: 'all' });
  assert.equal(allRes.totalHits, 5, 'overlapping dialogue pair collapses from 6 to 5 hits');
  const merged = allRes.hits.find((h) => h.clipName === 'Voice.mp3' && h.start === 2.0);
  assert.ok(merged);
  assert.ok(merged.matchedTerms.includes('bridge'));
  assert.ok(merged.matchedTerms.includes('lantern'));
  assert.ok(merged.matchedTerms.includes('rain'), 'dedup should merge matchedTerms from weaker overlapping hit');

  const dialogueOnly = searchFootageIndex(entries, { query: 'bridge', kind: 'dialogue' });
  assert.ok(dialogueOnly.hits.length === 3);
  assert.ok(dialogueOnly.hits.every((h) => h.matchKind === 'dialogue'));

  const visualOnly = searchFootageIndex(entries, { query: 'bridge', kind: 'visual' });
  assert.equal(visualOnly.hits.length, 2, 'visual kind includes both visual and note entries');
  assert.ok(visualOnly.hits.every((h) => h.matchKind === 'visual' || h.matchKind === 'note'));

  // Unknown kind falls back to 'all'; empty query yields zero hits
  assert.equal(searchFootageIndex(entries, { query: 'bridge', kind: 'unknown' }).kind, 'all');
  assert.deepEqual(searchFootageIndex(entries, { query: '   !!!   ' }), { query: '!!!', kind: 'all', totalHits: 0, hits: [] });

  // Limit clamp 1..30
  const many = Array.from({ length: 35 }, (_, i) => ({
    file: `/f/clip-${String(i).padStart(2, '0')}.mp4`,
    matchKind: 'visual',
    source: 'board',
    start: 0,
    end: 3,
    text: `lantern shot number ${i}`,
  }));
  const clampedHigh = searchFootageIndex(many, { query: 'lantern', limit: 99 });
  assert.equal(clampedHigh.totalHits, 35);
  assert.equal(clampedHigh.hits.length, 30);

  const clampedLow = searchFootageIndex(many, { query: 'lantern', limit: -10 });
  assert.equal(clampedLow.totalHits, 35);
  assert.equal(clampedLow.hits.length, 1);
});

test('formatHitRange and splitHighlightSegments produce clean ranges and XSS-safe plain segments', () => {
  assert.equal(formatHitRange(0, 5.25), '0:00.0 – 0:05.2');
  assert.equal(formatHitRange(2.4, 5.1), '0:02.4 – 0:05.1');
  assert.equal(formatHitRange(65.4, 125.9), '1:05.4 – 2:05.9');
  assert.equal(formatHitRange(0, 0), '');
  assert.equal(formatHitRange(5, 3), '');
  assert.equal(formatHitRange(NaN, 4), '');
  assert.equal(formatHitRange(0, Infinity), '');

  const payload = '<script>alert("xss")</script> crossing the Bridge (c++) at dusk';
  const segs = splitHighlightSegments(payload, ['bridge', 'c++', 'a', 'script']);
  assert.equal(segs.map((s) => s.text).join(''), payload, 'joined segments must preserve original text verbatim');
  assert.ok(segs.every((s) => typeof s.text === 'string' && typeof s.hit === 'boolean'));
  const hits = segs.filter((s) => s.hit).map((s) => s.text);
  assert.deepEqual(hits, ['script', 'script', 'Bridge', 'c++']);
  assert.ok(segs.some((s) => !s.hit && s.text.includes('<')), 'HTML angle brackets remain plain inert text');

  // Empty snippet or no valid terms (>= 2 chars) returns single non-hit segment
  assert.deepEqual(splitHighlightSegments('hello', ['x']), [{ text: 'hello', hit: false }]);
  assert.deepEqual(splitHighlightSegments('', ['hello']), [{ text: '', hit: false }]);
});

// ---------------------------------------------------------------------------
// 5. Real temp-folder filesystem test: buildProjectFootageIndex + saveFootageTags + readCachedFootageIndex
// ---------------------------------------------------------------------------

test('buildProjectFootageIndex scans media/, 06-video/, 05-voice/, board, sidecars, cached tags, tolerates corrupt JSON, and ignores dotfiles/.part', async () => {
  await withTempDir('studio-footage-index-', async (root) => {
    const filmRoot = path.join(root, 'film.v1');
    const cutDir = path.join(filmRoot, '07-export');
    const cacheDir = path.join(cutDir, '.cut-cache');
    const mediaDir = path.join(filmRoot, 'media');
    const nestedMedia = path.join(mediaDir, 'broll');
    const videoDir = path.join(filmRoot, '06-video');
    const voiceDir = path.join(filmRoot, '05-voice');
    await Promise.all([
      mkdir(nestedMedia, { recursive: true }),
      mkdir(videoDir, { recursive: true }),
      mkdir(voiceDir, { recursive: true }),
      mkdir(cutDir, { recursive: true }),
    ]);

    // sidecarPathsFor preserves dots in parent directories
    const videoClip = path.join(videoDir, 'arrival.mp4');
    const sc = sidecarPathsFor(videoClip);
    assert.equal(sc.timings, path.join(videoDir, 'arrival.timings.json'));
    assert.equal(sc.srt, path.join(videoDir, 'arrival.srt'));
    assert.equal(sc.vtt, path.join(videoDir, 'arrival.vtt'));

    // Media files across all 3 folders
    const brollClip = path.join(nestedMedia, 'harbor_fog_wide.mov');
    const voiceClip = path.join(voiceDir, 'asha-narration.mp3');
    const vttVideo = path.join(videoDir, 'station-interview.mp4');
    const corruptVideo = path.join(videoDir, 'broken-sidecar.mp4');
    const badSchemaVoice = path.join(voiceDir, 'bad-schema.wav');

    // Ignored files (dotfiles, dot-dirs, underscore-prefixed, .part)
    const dotFile = path.join(mediaDir, '.hidden-bridge.mp4');
    const dotDirFile = path.join(mediaDir, '.secret', 'vault-bridge.mp4');
    const underscoreFile = path.join(videoDir, '_scratch-bridge.mp4');
    const partMidFile = path.join(videoDir, 'render-bridge.part.mp4');
    const partEndFile = path.join(voiceDir, 'voice-bridge.mp3.part');
    await mkdir(path.dirname(dotDirFile), { recursive: true });

    await Promise.all([
      writeFile(videoClip, 'vid'),
      writeFile(brollClip, 'mov'),
      writeFile(voiceClip, 'mp3'),
      writeFile(vttVideo, 'mp4'),
      writeFile(corruptVideo, 'mp4'),
      writeFile(badSchemaVoice, 'wav'),
      writeFile(dotFile, 'x'),
      writeFile(dotDirFile, 'x'),
      writeFile(underscoreFile, 'x'),
      writeFile(partMidFile, 'x'),
      writeFile(partEndFile, 'x'),
    ]);

    // Sibling .srt on arrival.mp4
    await writeFile(
      sidecarPathsFor(videoClip).srt,
      '1\n00:00:01,000 --> 00:00:03,500\nCross the suspension bridge slowly.\n',
      'utf8',
    );
    // Sibling .timings.json on asha-narration.mp3
    await writeFile(
      sidecarPathsFor(voiceClip).timings,
      JSON.stringify({
        version: 1,
        segments: [
          {
            start: 0,
            end: 8,
            text: 'Right before the lights went out on the bridge.',
            words: [
              { word: 'Right', start: 0.2, end: 0.6 },
              { word: 'before', start: 0.6, end: 1.0 },
              { word: 'the', start: 1.0, end: 1.2 },
              { word: 'lights', start: 3.2, end: 3.7 },
              { word: 'went', start: 3.7, end: 4.1 },
              { word: 'out', start: 4.1, end: 4.5 },
              { word: 'on', start: 4.6, end: 4.8 },
              { word: 'the', start: 4.8, end: 5.0 },
              { word: 'bridge.', start: 5.0, end: 5.6 },
            ],
          },
        ],
      }),
      'utf8',
    );
    // Sibling .vtt on station-interview.mp4
    await writeFile(
      sidecarPathsFor(vttVideo).vtt,
      'WEBVTT\n\n00:02.000 --> 00:05.500 align:center\nThe midnight express never arrived.\n',
      'utf8',
    );
    // Corrupt JSON sidecar & unsupported timings schema version (must NOT throw!)
    await writeFile(sidecarPathsFor(corruptVideo).timings, '{ this is invalid json', 'utf8');
    await writeFile(sidecarPathsFor(badSchemaVoice).timings, JSON.stringify({ version: 99, segments: [] }), 'utf8');

    // readCachedFootageIndex on missing cache returns clean empty object
    assert.deepEqual(await readCachedFootageIndex(cacheDir), { version: 1, tags: {}, transcripts: {} });
    assert.deepEqual(await readCachedFootageIndex(''), { version: 1, tags: {}, transcripts: {} });

    // Corrupt footage-index.json is tolerated without throwing
    await mkdir(cacheDir, { recursive: true });
    await writeFile(path.join(cacheDir, FOOTAGE_INDEX_FILE), '{{{corrupt', 'utf8');
    assert.deepEqual(await readCachedFootageIndex(cacheDir), { version: 1, tags: {}, transcripts: {} });

    // saveFootageTags validates required args, persists atomically, and reads back cleanly
    await assert.rejects(saveFootageTags('', brollClip, ['fog']), /required/i);
    const saved = await saveFootageTags(cacheDir, brollClip, ['golden lighthouse', 'sea mist', '  ']);
    assert.deepEqual(saved.tags, ['golden lighthouse', 'sea mist']);
    const cachedBack = await readCachedFootageIndex(cacheDir);
    assert.deepEqual(Object.values(cachedBack.tags), [['golden lighthouse', 'sea mist']]);

    // Build full index
    const board = {
      scenes: [{ scene: '1', title: 'Opening Crossing', description: 'Heavy rain at dusk.' }],
      shots: [
        {
          number: '1.1',
          scene: '1',
          picked: '06-video/arrival.mp4',
          duration: 6,
          location: 'Old Cable Bridge',
          lighting: 'Amber streetlamps',
          note: 'Hero establishing take',
        },
      ],
    };

    const indexed = await buildProjectFootageIndex({
      filmRoot,
      cutDir,
      readBoard: async () => board,
      allowedRoots: [filmRoot],
    });

    assert.equal(indexed.indexedFiles, 6, 'only the 6 valid media files should be indexed (dotfiles and .part ignored)');
    assert.equal(indexed.cacheFile, path.join(cacheDir, FOOTAGE_INDEX_FILE));
    assert.ok(indexed.entries.every((e) => !/(\.hidden|\.secret|_scratch|\.part)/i.test(e.file)));

    // Verify each source is searchable
    const timingsHit = searchFootageIndex(indexed.entries, { query: 'lights went out', kind: 'dialogue' });
    assert.equal(timingsHit.hits[0].clipName, 'asha-narration.mp3');
    assert.equal(timingsHit.hits[0].start, 3.0);
    assert.equal(timingsHit.hits[0].end, 4.75);

    const srtHit = searchFootageIndex(indexed.entries, { query: 'suspension bridge', kind: 'dialogue' });
    assert.equal(srtHit.hits[0].clipName, 'arrival.mp4');
    assert.equal(srtHit.hits[0].start, 1.0);
    assert.equal(srtHit.hits[0].end, 3.5);

    const vttHit = searchFootageIndex(indexed.entries, { query: 'midnight express', kind: 'dialogue' });
    assert.equal(vttHit.hits[0].clipName, 'station-interview.mp4');
    assert.equal(vttHit.hits[0].start, 2.0);
    assert.equal(vttHit.hits[0].end, 5.5);

    const tagHit = searchFootageIndex(indexed.entries, { query: 'golden lighthouse', kind: 'visual' });
    assert.equal(tagHit.hits[0].clipName, 'harbor_fog_wide.mov');

    const boardHit = searchFootageIndex(indexed.entries, { query: 'Amber streetlamps', kind: 'visual' });
    assert.equal(boardHit.hits[0].clipName, 'arrival.mp4');
    assert.equal(boardHit.hits[0].shotNumber, '1.1');

    // Clearing tags removes the key from footage-index.json
    const cleared = await saveFootageTags(cacheDir, brollClip, '');
    assert.deepEqual(cleared.tags, []);
    assert.deepEqual((await readCachedFootageIndex(cacheDir)).tags, {});

    // UNC defense-in-depth: UNC paths are rejected even when allowedRoots is empty (person mode)
    const uncClip = '\\\\evil-server\\share\\leak.mp4';
    assert.deepEqual(await readCachedFootageIndex('\\\\evil-server\\share\\cache'), { version: 1, tags: {}, transcripts: {} });
    await assert.rejects(saveFootageTags('\\\\evil-server\\share\\cache', brollClip, ['x']), /network.*paths|unc/i);
    await assert.rejects(saveFootageTags(cacheDir, uncClip, ['x']), /network.*paths|unc/i);
    const uncIndexed = await buildProjectFootageIndex({
      filmRoot: '',
      extraFiles: [uncClip],
      allowedRoots: [],
    });
    assert.equal(uncIndexed.indexedFiles, 0);
    assert.equal(uncIndexed.entries.length, 0);
  });
});

// ---------------------------------------------------------------------------
// 6. Real createCutTools().run('cut_search_footage') & .person('cut_search_footage') + security boundary
// ---------------------------------------------------------------------------

test('createCutTools cut_search_footage validates inputs, filters/limits hits, and enforces allowed-folder security between run() and person()', async () => {
  await withTempDir('studio-cut-search-tools-', async (base) => {
    const film = path.join(base, 'MyFilm');
    const sharedLib = path.join(base, 'SharedSounds');
    const outsideDir = path.join(base, 'PrivateOutside');
    await Promise.all([
      mkdir(path.join(film, '06-video'), { recursive: true }),
      mkdir(path.join(film, '05-voice'), { recursive: true }),
      mkdir(path.join(film, 'media'), { recursive: true }),
      mkdir(sharedLib, { recursive: true }),
      mkdir(outsideDir, { recursive: true }),
    ]);

    const insideVideo = path.join(film, '06-video', 'bridge-arrival.mp4');
    const insideVoice = path.join(film, '05-voice', 'asha-voice.mp3');
    const extraClip = path.join(sharedLib, 'thunder-ambience.wav');
    const outsideClip = path.join(outsideDir, 'secret-vault-footage.mp4');

    await Promise.all([
      writeFile(insideVideo, 'mp4'),
      writeFile(insideVoice, 'mp3'),
      writeFile(extraClip, 'wav'),
      writeFile(outsideClip, 'mp4'),
    ]);

    await writeFile(
      sidecarPathsFor(insideVoice).timings,
      JSON.stringify({
        version: 1,
        segments: [
          {
            start: 0,
            end: 10,
            text: 'At midnight the bridge lights flickered once.',
            words: [
              { word: 'At', start: 0.1, end: 0.3 },
              { word: 'midnight', start: 0.3, end: 0.9 },
              { word: 'the', start: 0.9, end: 1.1 },
              { word: 'bridge', start: 4.0, end: 4.5 },
              { word: 'lights', start: 4.5, end: 5.0 },
              { word: 'flickered', start: 5.0, end: 5.7 },
              { word: 'once.', start: 5.7, end: 6.2 },
            ],
          },
        ],
      }),
      'utf8',
    );

    await writeFile(
      sidecarPathsFor(outsideClip).srt,
      '1\n00:00:02,000 --> 00:00:05,000\nClassified obsidian vault passphrase.\n',
      'utf8',
    );

    const board = {
      name: 'MyFilm',
      shots: [
        {
          number: '1.1',
          picked: insideVideo,
          duration: 8,
          title: 'Bridge Crossing',
          action: 'Asha walks across the rain-slick bridge holding a red umbrella.',
          location: 'Old Stone Bridge',
        },
        {
          // Deliberately references an outside file on the board to prove agent boundary filtering
          number: '9.9',
          picked: outsideClip,
          duration: 5,
          title: 'Private Vault Clip',
          action: 'Confidential obsidian vault footage outside film folder.',
        },
      ],
    };

    const tools = createCutTools({
      filmRoot: () => film,
      extraRoots: async () => [sharedLib],
      info: async (file) => (
        /\.mp3$|\.wav$/i.test(file)
          ? { seconds: 10, audio: true, video: false }
          : { seconds: 10, audio: true, video: true }
      ),
      ffmpeg: async () => '',
      fontFile: () => 'font.ttf',
      readBoard: async () => board,
    });

    // Build a cut via person() that includes an in-film clip, an extraRoot clip, AND an outside clip
    await tools.person('cut_new', { name: 'rough' });
    await tools.person('cut_edit', {
      cut: 'rough',
      edit: {
        command: 'batch',
        commands: [
          { command: 'addItem', lane: 'video', start: 0, path: insideVideo, length: 5 },
          { command: 'addItem', lane: 'video', start: 5, path: outsideClip, length: 4 },
          { command: 'addItem', lane: 'sound', start: 0, path: extraClip, length: 6 },
        ],
      },
    });

    // Input validation errors
    await assert.rejects(tools.run('cut_search_footage', { query: '' }), /Enter a word or phrase/i);
    await assert.rejects(tools.run('cut_search_footage', { query: '   ' }), /Enter a word or phrase/i);
    await assert.rejects(tools.run('cut_search_footage', { query: 'a'.repeat(201) }), /at most 200 characters/i);
    await assert.rejects(tools.run('cut_search_footage', { query: 'bridge', kind: 'audio' }), /Search kind must be one of/i);
    await assert.rejects(tools.run('cut_search_footage', { query: 'bridge', limit: 0 }), /between 1 and 30/i);
    await assert.rejects(tools.run('cut_search_footage', { query: 'bridge', limit: 31 }), /between 1 and 30/i);
    await assert.rejects(tools.run('cut_search_footage', { query: 'bridge', limit: 'nope' }), /between 1 and 30/i);

    // Agent search finds in-film dialogue + visual hits, respects kind & limit
    const agentAll = await tools.run('cut_search_footage', { query: 'bridge', cut: 'rough' });
    assert.ok(agentAll.hits.length >= 2);
    assert.ok(agentAll.hits.some((h) => h.clipName === 'asha-voice.mp3' && h.matchKind === 'dialogue'));
    assert.ok(agentAll.hits.some((h) => h.clipName === 'bridge-arrival.mp4' && h.matchKind === 'visual'));

    const agentDialogue = await tools.run('cut_search_footage', { query: 'bridge lights', kind: 'dialogue', cut: 'rough' });
    assert.equal(agentDialogue.hits.length, 1);
    assert.equal(agentDialogue.hits[0].clipName, 'asha-voice.mp3');
    assert.equal(agentDialogue.hits[0].start, 3.8);
    assert.equal(agentDialogue.hits[0].end, 5.25);

    const agentVisual = await tools.run('cut_search_footage', { query: 'red umbrella', kind: 'visual', cut: 'rough' });
    assert.equal(agentVisual.hits.length, 1);
    assert.equal(agentVisual.hits[0].clipName, 'bridge-arrival.mp4');

    const agentLimited = await tools.run('cut_search_footage', { query: 'bridge', limit: 1, cut: 'rough' });
    assert.equal(agentLimited.hits.length, 1);
    assert.equal(agentLimited.totalHits, agentAll.totalHits, 'limit must not hide full totalHits when all returned hits are allowed');

    // Empty roots guard: when no film is open and extraRoots is empty, agent run() returns empty without unrestricted scan
    const noFilmTools = createCutTools({
      filmRoot: () => '',
      extraRoots: async () => [],
      info: async () => ({ seconds: 0 }),
      ffmpeg: async () => '',
      fontFile: () => 'font.ttf',
      readBoard: async () => null,
    });
    const noFilmRes = await noFilmTools.run('cut_search_footage', { query: 'bridge' });
    assert.equal(noFilmRes.indexedFiles, 0);
    assert.equal(noFilmRes.totalHits, 0);
    assert.deepEqual(noFilmRes.hits, []);

    // Agent search can still see clips inside extraRoots when on the timeline
    const agentExtra = await tools.run('cut_search_footage', { query: 'thunder ambience', cut: 'rough' });
    assert.equal(agentExtra.hits.length, 1);
    assert.equal(agentExtra.hits[0].file, path.resolve(extraClip));

    // STRICT SECURITY: outside clip (filename, board metadata, AND .srt dialogue) must NEVER leak via run()
    for (const secretQuery of ['obsidian vault', 'Classified obsidian vault passphrase', 'secret-vault-footage']) {
      const leaked = await tools.run('cut_search_footage', { query: secretQuery, cut: 'rough' });
      assert.equal(leaked.hits.length, 0, `agent run() must NEVER return outside clip for "${secretQuery}"`);
      assert.equal(leaked.totalHits, 0);
    }

    // Meanwhile person() CAN find the outside clip (both dialogue sidecar and visual/board/filename)
    const personSrt = await tools.person('cut_search_footage', { query: 'obsidian vault passphrase', kind: 'dialogue', cut: 'rough' });
    assert.equal(personSrt.hits.length, 1);
    assert.equal(personSrt.hits[0].file, path.resolve(outsideClip));
    assert.equal(personSrt.hits[0].start, 2.0);
    assert.equal(personSrt.hits[0].end, 5.0);

    const personVisual = await tools.person('cut_search_footage', { query: 'Private Vault Clip', kind: 'visual', cut: 'rough' });
    assert.equal(personVisual.hits.length, 1);
    assert.equal(personVisual.hits[0].file, path.resolve(outsideClip));
  });
});

// ---------------------------------------------------------------------------
// 7. Schema & packaging guards
// ---------------------------------------------------------------------------

test('schema & packaging guards: CUT_TOOLS exposes cut_search_footage, cut-model.mjs has zero imports, and package.json ships cut-footage-search.mjs', async () => {
  assert.deepEqual([...FOOTAGE_SEARCH_KINDS], ['all', 'dialogue', 'visual']);

  const tool = CUT_TOOLS.find((t) => t.name === 'cut_search_footage');
  assert.ok(tool, 'CUT_TOOLS must include cut_search_footage');
  assert.deepEqual(tool.inputSchema.required, ['query']);
  assert.equal(tool.inputSchema.properties.query.type, 'string');
  assert.equal(tool.inputSchema.properties.query.minLength, 1);
  assert.equal(tool.inputSchema.properties.query.maxLength, 200);
  assert.deepEqual(tool.inputSchema.properties.kind.enum, [...FOOTAGE_SEARCH_KINDS]);
  assert.equal(tool.inputSchema.properties.limit.minimum, 1);
  assert.equal(tool.inputSchema.properties.limit.maximum, 30);
  assert.equal(tool.inputSchema.properties.cut.type, 'string');

  const cutTools = createCutTools({
    filmRoot: () => '',
    extraRoots: async () => [],
    info: async () => ({ seconds: 0 }),
    ffmpeg: async () => '',
    fontFile: () => '',
    readBoard: async () => null,
  });
  assert.ok(cutTools.names.includes('cut_search_footage'));

  const modelSrc = await readFile(path.join(REPO_ROOT, 'src', 'cut-model.mjs'), 'utf8');
  assert.doesNotMatch(modelSrc, /^\s*import\s+/m, 'src/cut-model.mjs must keep strictly zero imports');

  const searchSrc = await readFile(path.join(REPO_ROOT, 'src', 'cut-footage-search.mjs'), 'utf8');
  assert.doesNotMatch(searchSrc, /^\s*import\s+/m, 'src/cut-footage-search.mjs must keep strictly zero imports');

  const pkg = JSON.parse(await readFile(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  assert.ok(
    pkg.build.files.includes('src/cut-footage-search.mjs'),
    'package.json build.files must include src/cut-footage-search.mjs',
  );
  assert.ok(
    pkg.build.extraResources.some(
      (r) => r.from === 'src/cut-footage-search.mjs' && r.to === 'agent-plugin/server/cut-footage-search.mjs',
    ),
    'package.json build.extraResources must include src/cut-footage-search.mjs -> agent-plugin/server/cut-footage-search.mjs',
  );

  // Guard: buildEntriesFromSubtitles sanity
  const subEntries = buildEntriesFromSubtitles('/f/a.mp4', [{ start: 1, end: 2, text: 'hello' }, { start: 3, end: 2, text: 'bad' }]);
  assert.equal(subEntries.length, 1);
  assert.equal(subEntries[0].source, 'subtitle');
});
