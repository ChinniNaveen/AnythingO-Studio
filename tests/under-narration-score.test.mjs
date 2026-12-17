import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { songProblems } from '../src/music-notes.mjs';
import {
  CUE_LEAD_SECONDS,
  LOGO_BUILD_OFFSET_SECONDS,
  OUTRO_HOLD_SECONDS,
  UNDER_NARRATION_PRESET_IDS,
  alignCuesToTimings,
  buildCuesFromPreset,
  checkMusicSkillReport,
  clampPitchForInstrument,
  composeUnderNarrationSong,
  extractPauseGaps,
  isDuringSpeech,
  parseCueFlags,
  validateUnderNarrationSpec,
} from '../src/under-narration-score.mjs';
import { skillPaths } from '../electron/music-skill.mjs';
import {
  MCP_TOOL_MUSIC_UNDER_NARRATION_BUILD,
  assertSafeTempDir,
  buildUnderNarrationScore,
  createMusicUnderNarrationToolHandler,
  replaceDir,
  resolveUnderNarrationTempDir,
  validateUnderNarrationSpec as validateUnderNarrationSpecAsync,
} from '../electron/under-narration-runner.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..');

const SAMPLE_TIMINGS = {
  short: 'sample-octopus',
  duration_s: 52.72,
  lines: [
    { line: 's01', text: 'This animal has three hearts and blue blood.', start: 0.3, end: 5.5 },
    { line: 's02', text: 'Two of its hearts pump blood across its gills.', start: 6.6, end: 11.54 },
    { line: 's03', text: 'The third heart pushes blood to the body.', start: 12.64, end: 17.04 },
    { line: 's04', text: 'Instead of iron, it uses copper.', start: 17.94, end: 24.02 },
    { line: 's05', text: 'That blue blood works in freezing dark water.', start: 25.12, end: 29.92 },
    { line: 's06', text: 'But the moment it swims, its main heart stops.', start: 31.02, end: 36.86 },
    { line: 's07', text: 'Swimming drains it so fast it crawls instead.', start: 38.66, end: 43.2 },
    { line: 's08', text: 'Even the cleverest creature knows when to slow down.', start: 44.3, end: 48.54 },
    { line: 's09', text: 'Subscribe for more true stories.', start: 49.84, end: 52.22 },
  ],
};

const sha = (text) => createHash('sha256').update(text).digest('hex');
const exists = async (p) => { try { await stat(p); return true; } catch { return false; } };

async function withTempDir(fn) {
  const dir = await mkdtemp(path.join(tmpdir(), 'under-narration-test-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

async function setupFakeSkillBase(root) {
  const base = path.join(root, 'music-skill-base');
  const paths = skillPaths(base);
  await mkdir(path.join(paths.skill, 'scripts'), { recursive: true });
  await writeFile(path.join(paths.skill, 'scripts', 'studio.py'), 'print("fake studio")', 'utf8');
  await mkdir(path.dirname(paths.python), { recursive: true });
  await writeFile(paths.python, '', 'utf8');
  await writeFile(paths.config, JSON.stringify({ soundfonts: {} }), 'utf8');
  await writeFile(paths.done, JSON.stringify({ commit: 'test', doctor: 'PASS', usedBytes: 123 }), 'utf8');
  const manifest = { commit: 'test', files: { 'scripts/studio.py': sha('print("fake studio")') } };
  return { base, paths, manifest };
}

function makeGoodReport(durationSeconds = 55.72) {
  return {
    status: 'TECHNICAL_PASS_AUDITION_PENDING',
    checks: {
      finite: true,
      no_clipping: true,
      true_peak_ceiling: true,
      duration_exact: true,
      stereo_48k_24bit: true,
      tail_quiet: true,
    },
    master: {
      seconds: durationSeconds,
      integrated_lufs: -14.01,
      true_peak_dbtp: -1.1,
      lra_lu: 6.9,
      clipped_samples: 0,
    },
    mp3: {
      mp3_lufs: -14.01,
      mp3_true_peak_dbtp: -1.06,
      matches: true,
      over_full_scale: false,
    },
  };
}

test('alignCuesToTimings applies -0.275s lead (first at 0), total = last_end + 3.5s, logo = last_end + 0.1s', () => {
  const spec = buildCuesFromPreset('science-wonder', SAMPLE_TIMINGS);
  const plan = alignCuesToTimings(spec.cues, SAMPLE_TIMINGS, { bpm: spec.bpm });

  assert.equal(CUE_LEAD_SECONDS, 0.275);
  assert.equal(OUTRO_HOLD_SECONDS, 3.5);
  assert.equal(LOGO_BUILD_OFFSET_SECONDS, 0.1);

  assert.equal(plan.total, 55.72); // 52.22 + 3.5
  assert.equal(plan.logo, 52.32);  // 52.22 + 0.1
  assert.equal(plan.clockEnd, 54.72); // 55.72 - 1.0 tail

  assert.equal(plan.cues[0].start, 0);
  for (let i = 1; i < plan.cues.length; i += 1) {
    const expectedStart = Math.round((SAMPLE_TIMINGS.lines[i].start - 0.275) * 100) / 100;
    assert.equal(plan.cues[i].start, expectedStart, `cue ${i + 1} should lead sentence by 0.275 s`);
    assert.ok(Math.abs(plan.beatToSec(plan.cues[i].startBeat) - expectedStart) < 0.01);
  }
  assert.equal(plan.cues.at(-1).end, plan.total);
});

test('extractPauseGaps isolates pauses between spoken lines and composed melodic touches never clash with speech', () => {
  const gaps = extractPauseGaps(SAMPLE_TIMINGS);
  assert.equal(gaps.length, 8);
  for (const gap of gaps) {
    assert.ok(gap.duration >= 0.45);
    assert.equal(isDuringSpeech((gap.start + gap.end) / 2, SAMPLE_TIMINGS), false);
    const prev = SAMPLE_TIMINGS.lines[gap.afterLine - 1];
    const next = SAMPLE_TIMINGS.lines[gap.beforeLine - 1];
    assert.ok(gap.start >= prev.end + 0.08 - 1e-6);
    assert.ok(gap.end <= next.start - 0.12 + 1e-6);
  }

  const composed = composeUnderNarrationSong(
    buildCuesFromPreset('science-wonder', SAMPLE_TIMINGS),
    SAMPLE_TIMINGS,
  );
  const tch = composed.song.tracks.find((t) => t.id === 'tch');
  const tch2 = composed.song.tracks.find((t) => t.id === 'tch2');
  assert.ok(tch && tch.notes.length > 0, 'expected melodic touch notes in pauses');
  assert.ok(tch2 && tch2.notes.length > 0, 'expected secondary touch notes in pauses');

  for (const track of [tch, tch2]) {
    for (const note of track.notes) {
      const onsetSec = composed.plan.beatToSec(note.on);
      const insidePause = gaps.some((g) => onsetSec >= g.start - 0.02 && onsetSec <= g.end + 0.02);
      assert.ok(insidePause, `${track.id} note ${note.id} at ${onsetSec}s must land inside a pause gap`);
      assert.equal(isDuringSpeech(onsetSec, SAMPLE_TIMINGS, { padBefore: 0.05, padAfter: 0.05 }), false);
    }
  }
});

test('MIDI range guard auto-drops out-of-range notes by octaves (including vibes > MIDI 89 like Short 34)', () => {
  const exactCeiling = clampPitchForInstrument(89, 'vibes'); // F6 = 89
  assert.equal(exactCeiling.pitch, 89);
  assert.equal(exactCeiling.clamped, false);
  assert.equal(exactCeiling.octavesShifted, 0);

  const aboveByOne = clampPitchForInstrument(90, 'vibes'); // F#6 -> F#5 (78)
  assert.equal(aboveByOne.pitch, 78);
  assert.equal(aboveByOne.clamped, true);
  assert.equal(aboveByOne.octavesShifted, -1);

  const aboveOctave = clampPitchForInstrument(96, 'vibes'); // C7 -> C6 (84)
  assert.equal(aboveOctave.pitch, 84);
  assert.equal(aboveOctave.octavesShifted, -1);

  const twoOctavesAbove = clampPitchForInstrument(102, 'vibes'); // F#7 -> F#5 (78)
  assert.equal(twoOctavesAbove.pitch, 78);
  assert.equal(twoOctavesAbove.octavesShifted, -2);

  const belowFloor = clampPitchForInstrument(40, 'vibes'); // E2 -> E4 (64), above F3 (53)
  assert.equal(belowFloor.pitch, 64);
  assert.equal(belowFloor.octavesShifted, 2);

  // Short 34 regression: touch2='vibes' with chords G, A, B, F# where near(root, C5) + 12 exceeds MIDI 89.
  const short34Spec = {
    title: 'Secret Glow Regression',
    seed: 2734,
    bpm: 66,
    touch: 'celesta',
    touch2: 'vibes',
    logoChord: 'Cadd9',
    cues: [
      [1, 'magic', 'G', 0.35, 'airy'],
      [2, 'uv glow', 'A', 0.4, 'airy swell'],
      [3, 'accident', 'F#m', 0.35, 'pulse=pizz'],
      [4, 'turn', 'Bm', 0.3, 'hush'],
      [5, 'eggs', 'G', 0.4, 'pulse=pizz bubbles'],
      [6, 'electric', 'A', 0.4, 'pulse=tick'],
      [7, 'secrets', 'C', 0.5, 'swell choir'],
      [8, 'wonder', 'G', 0.45, 'choir'],
      [9, 'CTA', 'G', 0.4, ''],
    ],
  };

  const composed = composeUnderNarrationSong(short34Spec, SAMPLE_TIMINGS);
  assert.deepEqual(songProblems(composed.song), []);
  assert.ok(composed.rangeAdjustments.length > 0, 'expected auto-octave adjustments for vibes > MIDI 89');

  const vibesTrack = composed.song.tracks.find((t) => t.id === 'tch2');
  assert.ok(vibesTrack && vibesTrack.notes.length > 0);
  assert.deepEqual(vibesTrack.range, [53, 89]);
  for (const track of composed.song.tracks) {
    for (const note of track.notes) {
      assert.ok(
        note.pitch >= track.range[0] && note.pitch <= track.range[1],
        `Track ${track.id} note ${note.id} pitch ${note.pitch} out of [${track.range.join(', ')}]`,
      );
    }
  }
});

test('all four presets validate and compose schema-valid songs; validator rejects bad flags/chords/intensity', () => {
  assert.deepEqual([...UNDER_NARRATION_PRESET_IDS], ['science-wonder', 'epic-survival', 'tender-story', 'playful-nature']);
  for (const presetId of UNDER_NARRATION_PRESET_IDS) {
    const spec = buildCuesFromPreset(presetId, SAMPLE_TIMINGS);
    const check = validateUnderNarrationSpec(spec, { timings: SAMPLE_TIMINGS });
    assert.equal(check.valid, true, `${presetId}: ${check.errors.join('; ')}`);
    const composed = composeUnderNarrationSong(spec, SAMPLE_TIMINGS);
    assert.deepEqual(songProblems(composed.song), [], `${presetId} should produce valid music-production/v1 song`);
  }

  const flagsOk = parseCueFlags('pulse=heart hush swell choir airy drone bubbles silent');
  assert.equal(flagsOk.pulse, 'heart');
  assert.deepEqual(flagsOk.unknown, []);
  assert.equal(flagsOk.flags.length, 7);

  const badSpec = {
    title: 'Bad',
    bpm: 300,
    touch: 'kazoo',
    logoChord: 'Hmaj99',
    cues: [
      { line: 1, label: 'a', chord: 'Z#', intensity: 1.5, flags: 'pulse=dubstep laser' },
      { line: 1, label: 'dup', chord: 'C', intensity: -0.2, flags: '' },
    ],
  };
  const bad = validateUnderNarrationSpec(badSpec, { timings: SAMPLE_TIMINGS });
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.some((e) => /bpm/i.test(e)));
  assert.ok(bad.errors.some((e) => /touch/i.test(e)));
  assert.ok(bad.errors.some((e) => /logoChord/i.test(e)));
  assert.ok(bad.errors.some((e) => /unknown cue flag/i.test(e)));
  assert.ok(bad.errors.some((e) => /intensity/i.test(e)));
  assert.ok(bad.errors.some((e) => /strictly greater/i.test(e)));
});

test('checkMusicSkillReport enforces zero failed checks, loudness window, true-peak ceiling, and duration', () => {
  const good = checkMusicSkillReport(makeGoodReport(55.72), { expectedDurationSeconds: 55.72 });
  assert.equal(good.ok, true);
  assert.deepEqual(good.failedChecks, []);
  assert.equal(good.metrics.integratedLufs, -14.01);
  assert.equal(good.metrics.truePeakDbtp, -1.1);

  const failedCheck = checkMusicSkillReport({
    ...makeGoodReport(55.72),
    checks: { finite: true, no_clipping: false, tail_quiet: false },
  });
  assert.equal(failedCheck.ok, false);
  assert.deepEqual(failedCheck.failedChecks, ['no_clipping', 'tail_quiet']);

  const hotPeak = checkMusicSkillReport({
    ...makeGoodReport(55.72),
    master: { ...makeGoodReport(55.72).master, true_peak_dbtp: -0.2 },
  });
  assert.equal(hotPeak.ok, false);
  assert.ok(hotPeak.errors.some((e) => /true peak/i.test(e)));

  const quietMaster = checkMusicSkillReport({
    ...makeGoodReport(55.72),
    master: { ...makeGoodReport(55.72).master, integrated_lufs: -22.5 },
  });
  assert.equal(quietMaster.ok, false);
  assert.ok(quietMaster.errors.some((e) => /loudness/i.test(e)));

  const badDuration = checkMusicSkillReport(makeGoodReport(51.0), { expectedDurationSeconds: 55.72 });
  assert.equal(badDuration.ok, false);
  assert.ok(badDuration.errors.some((e) => /duration/i.test(e)));
});

test('configurable temp dir routing never references hardcoded personal/drive paths', async () => {
  await withTempDir(async (root) => {
    const projectDir = path.join(root, 'project-37');
    const workDrive = path.join(root, 'fast-work-drive');

    const defaultTmp = resolveUnderNarrationTempDir({ projectDir, slug: '37-octopus' });
    assert.equal(defaultTmp, path.join(projectDir, '.tmp-music', '37-octopus'));

    const configuredTmp = resolveUnderNarrationTempDir({ projectDir, slug: '37-octopus', workDrive });
    assert.equal(configuredTmp, path.join(workDrive, '.tmp-music', '37-octopus'));

    const explicitTmp = resolveUnderNarrationTempDir({ projectDir, tempDir: path.join(root, 'custom-tmp') });
    assert.equal(explicitTmp, path.join(root, 'custom-tmp'));
  });

  // Static audit: production files must contain ZERO hardcoded drive or personal temp paths.
  for (const rel of ['src/under-narration-score.mjs', 'electron/under-narration-runner.mjs']) {
    const src = await readFile(path.join(REPO_ROOT, rel), 'utf8');
    assert.doesNotMatch(src, /music-week-tmp/i, `${rel} must not reference music-week-tmp`);
    assert.doesNotMatch(src, /[A-Za-z]:\\/, `${rel} must not contain any hardcoded Windows drive paths`);
    assert.doesNotMatch(src, /\/Users\/|\/home\//, `${rel} must not contain personal home paths`);
  }
});

test('buildUnderNarrationScore routes temp stems, cleans up on success, archives prior out/, and auto-promotes master/preview', async () => {
  await withTempDir(async (root) => {
    const projectDir = path.join(root, 'my-short');
    const workDrive = path.join(root, 'work-temp');
    await mkdir(path.join(projectDir, 'voice'), { recursive: true });
    await writeFile(path.join(projectDir, 'voice', 'timings.json'), JSON.stringify(SAMPLE_TIMINGS), 'utf8');

    const { base, manifest } = await setupFakeSkillBase(root);
    let renderCount = 0;
    const calls = [];
    const exec = async (file, args, options) => {
      calls.push({ file, args, cwd: options?.cwd });
      const studioIdx = args.findIndex((a) => String(a).endsWith('studio.py'));
      const cmd = args[studioIdx + 1];
      if (cmd === 'validate') return { code: 0, stdout: 'OK', stderr: '' };
      if (cmd === 'render') {
        renderCount += 1;
        const outDir = args[args.indexOf('--output') + 1];
        const cacheDir = args[args.indexOf('--cache') + 1];
        assert.ok(outDir.startsWith(path.join(workDrive, '.tmp-music')));
        assert.equal(cacheDir, path.join(outDir, 'cache'));
        await mkdir(path.join(outDir, 'midi'), { recursive: true });
        await mkdir(path.join(outDir, 'stems'), { recursive: true });
        await writeFile(path.join(outDir, 'master.wav'), `RIFF-MASTER-WAV-RUN-${renderCount}`, 'utf8');
        await writeFile(path.join(outDir, 'preview.mp3'), `ID3-PREVIEW-MP3-RUN-${renderCount}`, 'utf8');
        await writeFile(path.join(outDir, 'stems', 'tch.wav'), 'STEM', 'utf8');
        await writeFile(path.join(outDir, 'midi', 'tch.mid'), 'MIDI', 'utf8');
        await writeFile(path.join(outDir, 'report.json'), JSON.stringify(makeGoodReport(55.72)), 'utf8');
        await writeFile(path.join(outDir, 'working-premix.wav'), 'LARGE-TEMP-PREMIX', 'utf8');
        return { code: 0, stdout: 'Render OK', stderr: '' };
      }
      return { code: 0, stdout: '', stderr: '' };
    };

    const result = await buildUnderNarrationScore({
      projectDir,
      slug: 'sample-octopus',
      preset: 'playful-nature',
      title: 'Octopus Pulse',
      toolPaths: { musicSkillBase: base },
      manifest,
      workDrive,
      exec,
    });

    assert.equal(result.ok, true);
    assert.equal(result.tempCleaned, true);
    assert.equal(await exists(result.tempDir), false, 'FluidSynth temp working dir should be removed on success');

    // Auto-promoted files exist in music/ with exact bytes matching music/out/.
    assert.equal(result.masterPath, path.join(projectDir, 'music', 'master.wav'));
    assert.equal(result.previewPath, path.join(projectDir, 'music', 'preview.mp3'));
    assert.equal(await readFile(result.masterPath, 'utf8'), 'RIFF-MASTER-WAV-RUN-1');
    assert.equal(await readFile(result.previewPath, 'utf8'), 'ID3-PREVIEW-MP3-RUN-1');
    assert.equal(await readFile(result.outMasterPath, 'utf8'), 'RIFF-MASTER-WAV-RUN-1');
    assert.equal(await exists(result.metaPath), true);

    assert.equal(calls.length, 2);
    assert.ok(calls[0].args.includes('validate'));
    assert.ok(calls[1].args.includes('render'));

    // Re-render archives prior out/ non-destructively and promotes new master.
    const second = await buildUnderNarrationScore({
      projectDir,
      slug: 'sample-octopus',
      preset: 'science-wonder',
      title: 'Octopus Pulse v2',
      skillBase: base,
      manifest,
      workDrive,
      exec,
    });
    assert.equal(await readFile(second.masterPath, 'utf8'), 'RIFF-MASTER-WAV-RUN-2');
    const musicEntries = await readdir(path.join(projectDir, 'music'));
    assert.ok(musicEntries.some((name) => name.startsWith('out-prev-')), 'previous out/ should be archived as out-prev-*');
  });
});

test('buildUnderNarrationScore fails cleanly on validate failure or failed report.json without promoting master.wav', async () => {
  await withTempDir(async (root) => {
    const projectDir = path.join(root, 'bad-report-short');
    await mkdir(path.join(projectDir, 'voice'), { recursive: true });
    await writeFile(path.join(projectDir, 'voice', 'timings.json'), JSON.stringify(SAMPLE_TIMINGS), 'utf8');

    const { base, manifest } = await setupFakeSkillBase(root);

    // 1. studio.py validate fails -> stops before render.
    let renderCalled = false;
    await assert.rejects(
      () => buildUnderNarrationScore({
        projectDir,
        preset: 'epic-survival',
        skillBase: base,
        manifest,
        exec: async (_file, args) => {
          if (args.includes('validate')) return { code: 2, stdout: '', stderr: 'pitch out of range' };
          if (args.includes('render')) renderCalled = true;
          return { code: 0, stdout: '', stderr: '' };
        },
      }),
      /music-skill validate failed/,
    );
    assert.equal(renderCalled, false);

    // 2. report.json has failed checks -> does not promote master.wav.
    const execBadReport = async (_file, args) => {
      if (args.includes('validate')) return { code: 0, stdout: 'OK', stderr: '' };
      if (args.includes('render')) {
        const outDir = args[args.indexOf('--output') + 1];
        await mkdir(outDir, { recursive: true });
        await writeFile(path.join(outDir, 'master.wav'), 'CLIPPED-WAV', 'utf8');
        await writeFile(path.join(outDir, 'preview.mp3'), 'CLIPPED-MP3', 'utf8');
        await writeFile(path.join(outDir, 'report.json'), JSON.stringify({
          ...makeGoodReport(55.72),
          checks: { finite: true, no_clipping: false, true_peak_ceiling: false },
          master: { ...makeGoodReport(55.72).master, true_peak_dbtp: 0.4, clipped_samples: 19 },
        }), 'utf8');
        return { code: 0, stdout: '', stderr: '' };
      }
      return { code: 0, stdout: '', stderr: '' };
    };

    await assert.rejects(
      () => buildUnderNarrationScore({
        projectDir,
        preset: 'epic-survival',
        skillBase: base,
        manifest,
        exec: execBadReport,
      }),
      (err) => {
        assert.match(err.message, /report\.json QA/);
        assert.deepEqual(err.reportCheck.failedChecks, ['no_clipping', 'true_peak_ceiling']);
        return true;
      },
    );

    assert.equal(await exists(path.join(projectDir, 'music', 'master.wav')), false, 'broken master.wav must NOT be promoted');
    assert.equal(await exists(path.join(projectDir, 'music', 'out', 'report.json')), true, 'report.json preserved in out/ for debugging');
  });
});

test('dryRun, async validateUnderNarrationSpec, and MCP tool descriptor music_under_narration_build work cleanly', async () => {
  await withTempDir(async (root) => {
    const projectDir = path.join(root, 'mcp-short');
    await mkdir(path.join(projectDir, 'voice'), { recursive: true });
    await writeFile(path.join(projectDir, 'voice', 'timings.json'), JSON.stringify(SAMPLE_TIMINGS), 'utf8');

    const asyncCheck = await validateUnderNarrationSpecAsync({ preset: 'tender-story', title: 'Gentle' }, { projectDir });
    assert.equal(asyncCheck.valid, true);
    assert.equal(asyncCheck.durationSeconds, 55.72);
    assert.equal(asyncCheck.pauseGapCount, 8);

    assert.equal(MCP_TOOL_MUSIC_UNDER_NARRATION_BUILD.name, 'music_under_narration_build');
    assert.deepEqual(MCP_TOOL_MUSIC_UNDER_NARRATION_BUILD.inputSchema.properties.preset.enum, [...UNDER_NARRATION_PRESET_IDS]);

    let execCalled = false;
    const handler = createMusicUnderNarrationToolHandler({
      getProjectDir: () => projectDir,
      exec: async () => { execCalled = true; return { code: 0, stdout: '', stderr: '' }; },
    });
    const res = await handler.handle({ preset: 'science-wonder', title: 'MCP Dry Run', dryRun: true });
    assert.equal(execCalled, false, 'dryRun should not spawn Python/FluidSynth');
    assert.equal(res.ok, true);
    assert.equal(res.dryRun, true);
    assert.equal(await exists(res.songPath), true);
  });
});

test('replaceDir handles cross-drive EXDEV on directories via recursive cp + atomic swap + cleanup', async () => {
  await withTempDir(async (root) => {
    const src = path.join(root, 'drive-a', 'stems');
    const dest = path.join(root, 'drive-b', 'out', 'stems');
    await mkdir(path.join(src, 'nested'), { recursive: true });
    await writeFile(path.join(src, 'tch.wav'), 'NEW-STEM-DATA', 'utf8');
    await writeFile(path.join(src, 'nested', 'sub.mid'), 'SUB-MIDI', 'utf8');

    // Pre-populate dest to verify existing directory replacement + backup cleanup.
    await mkdir(dest, { recursive: true });
    await writeFile(path.join(dest, 'old.wav'), 'OLD-STEM-DATA', 'utf8');

    const { rename: realRename } = await import('node:fs/promises');
    let simulatedExdev = false;
    await replaceDir(src, dest, {
      ops: {
        rename: async (from, to) => {
          // Simulate cross-drive EXDEV specifically when moving from drive-a into drive-b.
          if (from === src && to === dest) {
            simulatedExdev = true;
            throw Object.assign(new Error('EXDEV: cross-device link not permitted'), { code: 'EXDEV' });
          }
          return realRename(from, to);
        },
      },
    });

    assert.equal(simulatedExdev, true, 'expected EXDEV branch to execute');
    assert.equal(await exists(src), false, 'source directory should be removed after cross-drive move');
    assert.equal(await readFile(path.join(dest, 'tch.wav'), 'utf8'), 'NEW-STEM-DATA');
    assert.equal(await readFile(path.join(dest, 'nested', 'sub.mid'), 'utf8'), 'SUB-MIDI');
    assert.equal(await exists(path.join(dest, 'old.wav')), false, 'previous dest contents replaced cleanly');
    const siblings = await readdir(path.dirname(dest));
    assert.deepEqual(siblings, ['stems'], 'no leftover .old-* or .exdev-* backup dirs');
  });
});

test('assertSafeTempDir and buildUnderNarrationScore reject drive roots, projectDir, musicDir, and ancestors before deletion', async () => {
  await withTempDir(async (root) => {
    const projectDir = path.join(root, 'projects', 'short-37');
    const musicDir = path.join(projectDir, 'music');
    await mkdir(path.join(projectDir, 'voice'), { recursive: true });
    await writeFile(path.join(projectDir, 'voice', 'timings.json'), JSON.stringify(SAMPLE_TIMINGS), 'utf8');
    await writeFile(path.join(projectDir, 'keep-me.txt'), 'IMPORTANT', 'utf8');

    const driveRoot = path.parse(projectDir).root;
    const parentDir = path.dirname(projectDir);

    assert.throws(() => assertSafeTempDir(driveRoot, { protectedPaths: [projectDir] }), /drive or filesystem root/i);
    assert.throws(() => assertSafeTempDir(tmpdir(), { protectedPaths: [projectDir] }), /system temp root/i);
    assert.throws(() => resolveUnderNarrationTempDir({ projectDir, tempDir: projectDir }), /cannot equal or contain/i);
    assert.throws(() => resolveUnderNarrationTempDir({ projectDir, tempDir: parentDir }), /cannot equal or contain/i);
    assert.throws(() => resolveUnderNarrationTempDir({ projectDir, musicDir, tempDir: musicDir }), /cannot equal or contain/i);
    assert.throws(() => resolveUnderNarrationTempDir({ projectDir, musicDir, tempDir: path.join(musicDir, 'out') }), /cannot reside inside/i);

    const { base, manifest } = await setupFakeSkillBase(root);
    let execCalled = false;
    await assert.rejects(
      () => buildUnderNarrationScore({
        projectDir,
        preset: 'science-wonder',
        tempDir: projectDir,
        skillBase: base,
        manifest,
        exec: async () => { execCalled = true; return { code: 0, stdout: '', stderr: '' }; },
      }),
      /Unsafe tempDir/i,
    );
    assert.equal(execCalled, false);
    assert.equal(await readFile(path.join(projectDir, 'keep-me.txt'), 'utf8'), 'IMPORTANT', 'projectDir must never be deleted');
  });
});
