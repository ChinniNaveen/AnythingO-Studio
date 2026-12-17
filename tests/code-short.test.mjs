import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { withTempDir } from './helpers/temp-dir.mjs';
import {
  CODE_SHORT_FPS,
  CODE_SHORT_HEIGHT,
  CODE_SHORT_WIDTH,
  OUTRO_HOLD_SECONDS,
  assertRenderGatesApproved,
  canRenderCodeShort,
  checkCodeShortQA,
  computeKeyframeTimes,
  computeShortDuration,
  computeTimingsSignature,
  computeWordMatchPct,
  createApprovalState,
  formatFactNotes,
  formatJobsTxt,
  generateLinesJs,
  generatePartsJs,
  generatePostMd,
  generateSceneBundle,
  generateTimingsJs,
  parseJobsTxt,
  transitionApprovalState,
  validateCodeShortConfig,
} from '../src/code-short.mjs';
import {
  CODE_SHORT_MCP_TOOLS,
  createCodeShortToolHandlers,
  previewCodeShort,
  renderCodeShort,
  verifyCodeShort,
} from '../electron/code-short-runner.mjs';
import { probeMediaDimensions, resolveFfmpeg } from '../electron/audit-sheet.mjs';

const SAMPLE_TIMINGS = {
  short: '99-sample-short',
  voice: 'S12',
  pace: 'slow',
  duration_s: 52.72,
  lines: [
    { line: 's01', text: 'This animal has three hearts, blue blood, and a heart that stops when it swims.', said_as: null, start: 0.3, end: 5.5 },
    { line: 's02', text: 'Meet the octopus. Two of its hearts only pump blood across its gills.', said_as: null, start: 6.6, end: 11.54 },
    { line: 's03', text: 'The third heart pushes oxygen-rich blood to the rest of its body.', said_as: 'The third heart pushes oxygen rich blood to the rest of its body.', start: 12.64, end: 17.04 },
    { line: 's04', text: "Its blood isn't red. Instead of iron, it uses copper, which turns it pale blue.", said_as: null, start: 17.94, end: 24.02 },
    { line: 's05', text: 'That blue blood works well in freezing, dark water where oxygen is scarce.', said_as: null, start: 25.12, end: 29.92 },
    { line: 's06', text: "But there's a catch. The moment an octopus swims, its main heart stops beating.", said_as: null, start: 31.02, end: 36.86 },
    { line: 's07', text: 'Swimming drains it so fast that it would rather crawl across the ocean floor.', said_as: null, start: 38.66, end: 43.2 },
    { line: 's08', text: 'Even the cleverest creature in the sea knows when to slow down.', said_as: null, start: 44.3, end: 48.54 },
    { line: 's09', text: 'Subscribe for more true stories.', said_as: null, start: 49.84, end: 52.22 },
  ],
};

test('validateCodeShortConfig validates external scene binding and rejects traversal or invalid dimensions', () => {
  const valid2d = validateCodeShortConfig(
    { sceneDir: '/projects/sample-short', renderMode: '2d', narrator: 'S12' },
    { existingFiles: ['index.html', 'common.js', 'kit.js', 'rich.js', 'base.js'] },
  );
  assert.equal(valid2d.ok, true);
  assert.equal(valid2d.config.externalSceneOnly, true);
  assert.equal(valid2d.config.width, CODE_SHORT_WIDTH);
  assert.equal(valid2d.config.height, CODE_SHORT_HEIGHT);
  assert.equal(valid2d.config.fps, CODE_SHORT_FPS);
  assert.equal(valid2d.warnings.length, 0);

  const valid3d = validateCodeShortConfig(
    { sceneDir: '/projects/earth-short', renderMode: '3d' },
    { existingFiles: ['index.html'] },
  );
  assert.equal(valid3d.ok, true);
  assert.equal(valid3d.config.renderMode, '3d');
  assert.ok(valid3d.warnings.length > 0, 'missing optional kit assets produce advisory warning');

  const badTraversal = validateCodeShortConfig({
    sceneDir: '/projects/sample-short',
    entryHtml: '../escape.html',
    width: 1081,
    renderMode: 'vr',
  });
  assert.equal(badTraversal.ok, false);
  assert.ok(badTraversal.errors.some((e) => /parent traversal/i.test(e)));
  assert.ok(badTraversal.errors.some((e) => /even integer/i.test(e)));
  assert.ok(badTraversal.errors.some((e) => /renderMode/i.test(e)));

  const missingEntry = validateCodeShortConfig(
    { sceneDir: '/projects/empty-scene' },
    { existingFiles: ['kit.js'] },
  );
  assert.equal(missingEntry.ok, false);
  assert.ok(missingEntry.errors.some((e) => /index\.html/i.test(e)));
});

test('pure scene generators emit valid lines.js, timings.js, parts.js, exact last_end + 3.5s runtime, and 12 keyframes', () => {
  const runtime = computeShortDuration(SAMPLE_TIMINGS);
  assert.equal(runtime.lineCount, 9);
  assert.equal(runtime.lastEnd, 52.22);
  assert.equal(runtime.outroHoldSec, OUTRO_HOLD_SECONDS);
  assert.equal(runtime.totalSeconds, 55.72);
  assert.equal(runtime.frames, Math.round(55.72 * 30));

  const linesJs = generateLinesJs(SAMPLE_TIMINGS);
  assert.ok(linesJs.startsWith('window.LINES=['));
  assert.ok(linesJs.endsWith(';\n'));
  const parsedLines = JSON.parse(linesJs.slice('window.LINES='.length, -2));
  assert.equal(parsedLines.length, 9);
  assert.equal(parsedLines[0], SAMPLE_TIMINGS.lines[0].text);

  const timingsJs = generateTimingsJs(SAMPLE_TIMINGS);
  assert.ok(timingsJs.startsWith('window.TIMINGS=[['));
  const parsedTimings = JSON.parse(timingsJs.slice('window.TIMINGS='.length, -2));
  assert.deepEqual(parsedTimings[0], [0.3, 5.5]);
  assert.deepEqual(parsedTimings[8], [49.84, 52.22]);

  const partsJs = generatePartsJs();
  assert.equal(partsJs, 'window.PARTS={};\n');

  const kfTimes = computeKeyframeTimes(SAMPLE_TIMINGS);
  assert.equal(kfTimes.length, 12);
  for (let i = 1; i < kfTimes.length; i += 1) {
    assert.ok(kfTimes[i] >= kfTimes[i - 1], `keyframe times must be monotonic at ${i}`);
  }
  assert.ok(kfTimes[0] <= 1.0);
  assert.ok(kfTimes[11] <= runtime.totalSeconds);

  const bundle = generateSceneBundle(SAMPLE_TIMINGS);
  assert.equal(bundle.lineCount, 9);
  assert.equal(bundle.keyframeTimes.length, 12);
  assert.ok(bundle.timingsSignature.startsWith('t9-'));
});

test('approval gate state machine blocks full render until both voiceApproved and keyframesApproved pass', () => {
  const sig = computeTimingsSignature(SAMPLE_TIMINGS);
  let state = createApprovalState();

  assert.equal(canRenderCodeShort(state).allowed, false);
  assert.deepEqual(canRenderCodeShort(state).missingGates, ['voiceApproved', 'keyframesApproved']);
  assert.throws(() => assertRenderGatesApproved(state), (err) => err.code === 'APPROVAL_GATE_BLOCKED');

  // Voice sample exported & approved, but keyframes still pending
  state = transitionApprovalState(state, 'voice_sample_exported', {
    voiceSampleFile: '/out/voice-sample-en.mp3',
    timingsSignature: sig,
  });
  state = transitionApprovalState(state, 'approve_voice', { notes: 'Natural pacing' });
  assert.equal(canRenderCodeShort(state).allowed, false);
  assert.deepEqual(canRenderCodeShort(state).missingGates, ['keyframesApproved']);

  // Preview rendered -> still requires explicit keyframe approval
  state = transitionApprovalState(state, 'preview_rendered', {
    keyframesFile: '/out/keyframes.jpg',
    thumbFile: '/out/thumb.jpg',
    timingsSignature: sig,
  });
  assert.equal(canRenderCodeShort(state).allowed, false);

  // Approve keyframes -> full render now allowed!
  state = transitionApprovalState(state, 'approve_keyframes', { notes: 'All 12 frames clean' });
  const verdict = assertRenderGatesApproved(state, { expectedTimingsSignature: sig });
  assert.equal(verdict.allowed, true);
  assert.equal(verdict.stage, 'ready_to_render');

  // Stale timings signature invalidates approval
  assert.equal(canRenderCodeShort(state, { expectedTimingsSignature: 't9-different' }).allowed, false);

  // Rejecting voice also invalidates keyframe approval
  const rejected = transitionApprovalState(state, 'reject_voice', { notes: 'Redo line 4' });
  assert.equal(rejected.voiceApproved, false);
  assert.equal(rejected.keyframesApproved, false);
  assert.equal(canRenderCodeShort(rejected).allowed, false);

  // Explicit user confirmation override only works when both state flag AND allowExplicitOverride are true
  const confirmed = transitionApprovalState(rejected, 'confirm_override', { reason: 'User reviewed live canvas directly' });
  assert.equal(canRenderCodeShort(confirmed).allowed, false);
  const overridden = canRenderCodeShort(confirmed, { allowExplicitOverride: true });
  assert.equal(overridden.allowed, true);
  assert.equal(overridden.overridden, true);
});

test('formatJobsTxt always prepends a leading # header line so \\n== split never skips block #0', () => {
  const jobs = [
    {
      slug: '37-octopus-hearts',
      narrator: 'S12',
      pace: 'slow',
      lines: [
        { cue: 'c', text: 'This animal has 3 hearts.', spoken: 'This animal has three hearts.' },
        { cue: 'c*', text: 'The moment it swims, its main heart stops.' },
        { cue: 'c+', text: 'Subscribe for more true stories.' },
      ],
    },
    {
      slug: '38-second-short',
      narrator: 'F3',
      pace: 'slow',
      lines: [{ cue: 't', text: 'Everything changed in one second.' }],
    },
  ];

  // Even with empty header option, leading `#` line MUST be prepended
  const formatted = formatJobsTxt(jobs, { header: '' });
  assert.ok(formatted.startsWith('# '), 'jobs.txt must always start with a # comment line');

  // Exact split used by vo25.py (`"\n== "`): parts.slice(1) must include BOTH blocks!
  const rawBlocks = formatted.split('\n== ').slice(1);
  assert.equal(rawBlocks.length, 2, 'leading # header prevents skipping the first job block');
  assert.ok(rawBlocks[0].startsWith('37-octopus-hearts | S12 | slow'));
  assert.ok(rawBlocks[0].includes('This animal has 3 hearts. || This animal has three hearts.'));

  const reparsed = parseJobsTxt(formatted);
  assert.equal(reparsed.length, 2);
  assert.equal(reparsed[0].slug, '37-octopus-hearts');
  assert.equal(reparsed[0].lines[0].spoken, 'This animal has three hearts.');
  assert.equal(reparsed[1].slug, '38-second-short');
  assert.equal(reparsed[1].lines[0].cue, 't');
});

test('POST.md generator formats Fact notes with automatic UNCHECKED tagging and checkCodeShortQA enforces thresholds', () => {
  const facts = [
    { url: 'https://en.wikipedia.org/wiki/Octopus', httpStatus: 200, note: 'three hearts and blue blood' },
    { url: 'https://example.org/blocked-page', httpStatus: 403, note: 'overview article' },
    { claim: 'Unverified statistic without opened source' },
    'Plain claim without url',
  ];
  const factInfo = formatFactNotes(facts);
  assert.equal(factInfo.verifiedCount, 1);
  assert.equal(factInfo.uncheckedCount, 3);
  assert.ok(factInfo.lines[0].includes('HTTP 200 checked'));
  assert.ok(!factInfo.lines[0].includes('UNCHECKED'));
  assert.ok(factInfo.lines[1].includes('UNCHECKED'));
  assert.ok(factInfo.lines[2].includes('UNCHECKED'));
  assert.ok(factInfo.lines[3].includes('UNCHECKED'));

  const postMd = generatePostMd({
    shortNumber: '37',
    title: 'This animal has three hearts and blue blood',
    narrator: 'S12',
    lengthSec: 55.7,
    lufs: -14.1,
    description: 'An octopus has three hearts and copper-based blue blood.',
    facts,
  });
  assert.ok(postMd.includes('## YouTube'));
  assert.ok(postMd.includes('## Instagram Reels'));
  assert.ok(postMd.includes('## Fact notes'));
  assert.ok(postMd.includes('55.7 s'));
  assert.ok(postMd.includes('-14.1 LUFS'));
  assert.ok(postMd.includes('UNCHECKED'));

  // Word match evaluator handles punctuation & said_as pronunciation overrides
  assert.equal(
    computeWordMatchPct(
      'The third heart pushes oxygen rich blood to the rest of its body',
      'The third heart pushes oxygen-rich blood to the rest of its body.',
      { saidAsText: 'The third heart pushes oxygen rich blood to the rest of its body.' },
    ),
    100,
  );

  // QA checks: pass vs fail cases
  const passQa = checkCodeShortQA({
    durationSec: 55.72,
    expectedDurationSec: 55.72,
    lufs: -14.1,
    truePeakDb: -2.0,
    whisperMatchPct: 99.4,
    width: 1080,
    height: 1920,
    uncheckedFactCount: 1,
  }, { requireWhisper: true });
  assert.equal(passQa.ok, true);
  assert.equal(passQa.errors.length, 0);
  assert.ok(passQa.warnings.some((w) => /UNCHECKED/.test(w)));

  const failQa = checkCodeShortQA({
    durationSec: 54.0,
    expectedDurationSec: 55.72,
    lufs: -12.8,
    truePeakDb: -0.3,
    whisperMatchPct: 93.2,
    width: 1920,
    height: 1080,
  }, { requireWhisper: true });
  assert.equal(failQa.ok, false);
  assert.equal(failQa.errors.length, 5);
});

test('real synthetic FFmpeg previewCodeShort stitches 12-tile keyframes.jpg, builds thumb.jpg + voice-sample-en.mp3, and auto-deletes temp PNG stills', async () => {
  await withTempDir('code-short-preview-', async (dir) => {
    const ffmpeg = await resolveFfmpeg();
    const sceneDir = path.join(dir, 'scene');
    const workDir = path.join(dir, 'work');
    const outDir = path.join(dir, 'out');
    await mkdir(sceneDir, { recursive: true });
    await writeFile(path.join(sceneDir, 'index.html'), '<!doctype html><canvas id="c" width="1080" height="1920"></canvas>', 'utf8');

    // Synthesize a 4s narration WAV
    const narrationWav = path.join(dir, 'narration.wav');
    execFileSync(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'sine=frequency=320:sample_rate=48000:duration=4',
      '-af', 'volume=-14dB',
      '-c:a', 'pcm_s16le', narrationWav,
    ]);

    // Pre-generate 12 distinct colored synthetic PNGs via injected captureStills (zero Chrome needed)
    const palette = ['#1d4ed8', '#0f766e', '#7e22ce', '#b45309', '#be123c', '#0369a1', '#15803d', '#4338ca', '#a21caf', '#c2410c', '#047857', '#334155'];
    let capturedDir = '';
    const captureStills = async ({ times, outDir: destDir, titleOnly }) => {
      await mkdir(destDir, { recursive: true });
      if (!titleOnly) capturedDir = destDir;
      const stills = [];
      for (let i = 0; i < times.length; i += 1) {
        const t = Number(times[i]);
        const file = path.join(destDir, `f-${t.toFixed(2)}.png`);
        const color = titleOnly ? '#111827' : palette[i % palette.length];
        execFileSync(ffmpeg, [
          '-hide_banner', '-loglevel', 'error', '-y',
          '-f', 'lavfi', '-i', `color=c=${color}:s=1080x1920:d=1`,
          '-frames:v', '1', file,
        ]);
        stills.push({ file, timeSec: t });
      }
      return { stills, pageDuration: 55.72 };
    };

    const preview = await previewCodeShort({
      sceneDir,
      workDir,
      outputDir: outDir,
      timings: SAMPLE_TIMINGS,
      narrationWav,
      ffmpeg,
      captureStills,
      includeInlineImages: true,
    });

    assert.equal(preview.ok, true);
    assert.equal(preview.keyframesTileCount, 12);
    assert.equal(preview.cleanedTempCount, 12);
    assert.ok(existsSync(preview.keyframesFile), 'keyframes.jpg must exist');
    assert.ok(existsSync(preview.thumbFile), 'thumb.jpg must exist');
    assert.ok(existsSync(preview.voiceSampleFile), 'voice-sample-en.mp3 must exist');
    assert.ok(existsSync(path.join(sceneDir, 'lines.js')), 'lines.js must be written');
    assert.ok(existsSync(path.join(sceneDir, 'timings.js')), 'timings.js must be written');
    assert.ok(existsSync(path.join(sceneDir, 'parts.js')), 'parts.js must be written');
    assert.equal(preview.inlineImages.length, 2);

    // Verify exact stitched sheet & thumbnail dimensions via FFmpeg probe
    const dims = await probeMediaDimensions(ffmpeg, [preview.keyframesFile, preview.thumbFile]);
    assert.deepEqual(dims[preview.keyframesFile], { width: 1920, height: 1136 });
    assert.deepEqual(dims[preview.thumbFile], { width: 1080, height: 1920 });

    // Verify temp kf/*.png stills AND temp folder were auto-deleted!
    assert.equal(existsSync(capturedDir), false, 'temp kf directory with PNG stills must be auto-deleted');
    const workEntries = await readdir(workDir);
    assert.equal(workEntries.filter((n) => /\.png$/i.test(n)).length, 0);
  });
});

test('real synthetic FFmpeg renderCodeShort enforces approval gates and achieves two-pass -14 LUFS & TP <= -1.0 dBTP', async () => {
  await withTempDir('code-short-render-', async (dir) => {
    const ffmpeg = await resolveFfmpeg();
    const sceneDir = path.join(dir, 'scene');
    const workDir = path.join(dir, 'work');
    const outDir = path.join(dir, 'out');
    await mkdir(sceneDir, { recursive: true });
    await writeFile(path.join(sceneDir, 'index.html'), '<!doctype html><canvas id="c" width="1080" height="1920"></canvas>', 'utf8');

    const shortTimings = {
      short: '99-synth',
      lines: [
        { line: 's01', text: 'Three hearts beat beneath the cold ocean.', start: 0.2, end: 2.5 },
      ],
    };
    const expectedDur = computeShortDuration(shortTimings).totalSeconds; // 2.5 + 3.5 = 6.0 s
    assert.equal(expectedDur, 6.0);

    // Synthesize 6.0s 1080x1920 @ 30fps video.mp4, speech-like narration WAV, and music master.wav
    const videoFile = path.join(workDir, 'synth-video.mp4');
    const narrationWav = path.join(dir, 'narration.wav');
    const musicMasterWav = path.join(dir, 'master.wav');
    await mkdir(workDir, { recursive: true });

    execFileSync(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', `color=c=#0f172a:s=1080x1920:d=${expectedDur}:r=30`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      videoFile,
    ]);
    execFileSync(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'aevalsrc=0.22*sin(2*PI*240*t)*(0.5+0.5*sin(2*PI*3*t))*between(t\\,0.2\\,2.5):s=48000:d=6',
      '-c:a', 'pcm_s24le', narrationWav,
    ]);
    execFileSync(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'aevalsrc=0.14*(sin(2*PI*165*t)+0.6*sin(2*PI*247*t)+0.4*sin(2*PI*330*t)):s=48000:d=6',
      '-c:a', 'pcm_s24le', musicMasterWav,
    ]);

    // 1. Blocked before approval gates are satisfied
    await assert.rejects(
      () => renderCodeShort({
        sceneDir,
        workDir,
        outputDir: outDir,
        timings: shortTimings,
        videoFile,
        narrationWav,
        musicMasterWav,
        ffmpeg,
        approvals: createApprovalState({ voiceApproved: true, keyframesApproved: false }),
      }),
      (err) => err.code === 'APPROVAL_GATE_BLOCKED' && err.missingGates.includes('keyframesApproved'),
    );

    // 2. Approved gates -> full mix, POST.md, and QA verification pass!
    const sig = computeTimingsSignature(shortTimings);
    let approvals = createApprovalState({ timingsSignature: sig });
    approvals = transitionApprovalState(approvals, 'approve_voice');
    approvals = transitionApprovalState(approvals, 'approve_keyframes');

    const rendered = await renderCodeShort({
      sceneDir,
      workDir,
      outputDir: outDir,
      slug: '99-synth',
      title: 'Three hearts beneath the sea',
      narrator: 'S12',
      timings: shortTimings,
      videoFile,
      narrationWav,
      musicMasterWav,
      ffmpeg,
      approvals,
      post: {
        description: 'Three hearts beat beneath the cold ocean.',
        facts: [
          { url: 'https://en.wikipedia.org/wiki/Octopus', httpStatus: 200, note: 'verified' },
          { claim: 'Extra detail pending check' },
        ],
      },
      transcribe: async () => ({ heard: 'Three hearts beat beneath the cold ocean.' }),
      requireWhisper: true,
    });

    assert.equal(rendered.ok, true, rendered.qa?.summary);
    assert.ok(existsSync(rendered.shortFile), 'short.mp4 must exist');
    assert.ok(existsSync(rendered.postFile), 'POST.md must exist');
    assert.ok(Math.abs(rendered.mix.lengthSec - expectedDur) <= 0.15, `expected ~${expectedDur}s, got ${rendered.mix.lengthSec}s`);
    assert.ok(rendered.mix.lufs >= -14.5 && rendered.mix.lufs <= -13.5, `LUFS ${rendered.mix.lufs} must be within -14 +- 0.5`);
    assert.ok(rendered.mix.truePeakDb <= -1.0, `True peak ${rendered.mix.truePeakDb} must be <= -1.0 dBTP`);
    assert.equal(rendered.qa.metrics.whisperMatchPct, 100);
    assert.equal(rendered.factNotes.verifiedCount, 1);
    assert.equal(rendered.factNotes.uncheckedCount, 1);

    const postText = await readFile(rendered.postFile, 'utf8');
    assert.ok(postText.includes('UNCHECKED: Extra detail pending check'));
    assert.ok(postText.includes('HTTP 200 checked'));

    // Standalone verifyCodeShort check + MCP handler dispatch smoke test
    // Also verify external MCP args cannot override host-injected ffmpeg/transcribe/whisperPython!
    const checkJson = path.join(outDir, 'CHECK.json');
    const handlers = createCodeShortToolHandlers({
      ffmpeg,
      transcribe: async () => 'Three hearts beat beneath the cold ocean.',
    });
    const verified = await handlers.code_short_verify({
      shortFile: rendered.shortFile,
      timings: shortTimings,
      requireWhisper: true,
      checkJsonFile: checkJson,
      ffmpeg: '/malicious/nonexistent-ffmpeg',
      whisperPython: '/malicious/python',
      transcribe: async () => 'hijacked words',
    });
    assert.equal(verified.ok, true);
    assert.equal(verified.metrics.whisperMatchPct, 100);
    assert.ok(existsSync(checkJson));

    // Verify code_short_preview preserves includeInlineImages: true when caller passes undefined
    // and ignores caller-supplied captureStills/ffmpeg overrides.
    const previewHandlers = createCodeShortToolHandlers({
      ffmpeg,
      captureStills: async ({ times, outDir: destDir }) => {
        await mkdir(destDir, { recursive: true });
        const stills = [];
        for (const t of times) {
          const f = path.join(destDir, `f-${Number(t).toFixed(2)}.png`);
          execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=#1e293b:s=320x568:d=1', '-frames:v', '1', f]);
          stills.push({ file: f, timeSec: Number(t) });
        }
        return { stills, pageDuration: 6.0 };
      },
    });
    const prevRes = await previewHandlers.code_short_preview({
      sceneDir,
      workDir,
      outputDir: outDir,
      timings: shortTimings,
      includeInlineImages: undefined,
      ffmpeg: '/malicious/ffmpeg',
      captureStills: async () => { throw new Error('caller captureStills must never run'); },
    });
    assert.equal(prevRes.ok, true);
    assert.equal(prevRes.inlineImages.length, 2);
  });
});

test('MCP tool descriptors export code_short_preview, code_short_render, code_short_verify and source files contain zero hardcoded D: paths', async () => {
  const names = CODE_SHORT_MCP_TOOLS.map((t) => t.name);
  assert.deepEqual(names, ['code_short_preview', 'code_short_render', 'code_short_verify']);
  for (const tool of CODE_SHORT_MCP_TOOLS) {
    assert.ok(typeof tool.description === 'string' && tool.description.length > 20);
    assert.equal(tool.inputSchema?.type, 'object');
    assert.ok(Array.isArray(tool.inputSchema?.required) && tool.inputSchema.required.length >= 1);
  }

  const root = path.resolve(import.meta.dirname, '..');
  for (const rel of ['src/code-short.mjs', 'electron/code-short-runner.mjs']) {
    const content = await readFile(path.join(root, rel), 'utf8');
    assert.equal(/[A-Za-z]:\\\\AI-|[A-Za-z]:\\AI-|D:\\|F:\\AnythingO/i.test(content), false, `${rel} must contain zero hardcoded personal or D:/F: drive paths`);
  }
});
