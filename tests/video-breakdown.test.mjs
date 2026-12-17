import test from 'node:test';
import { trackedMkdtempSync as mkdtempSync } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, transform } from 'esbuild';
import {
  VIDEO_BREAKDOWN_SENSITIVITIES,
  buildPacingBreakdown,
  clampSceneThreshold,
  formatBreakdownBrief,
  parseSceneShowinfo,
} from '../src/video-breakdown.mjs';
import { analyzeReferenceVideo } from '../electron/video-breakdown.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

async function resolveStaticTools() {
  let ffmpeg = '';
  let ffprobe = '';
  try {
    const mod = await import('ffmpeg-static');
    if (mod?.default && existsSync(mod.default)) ffmpeg = mod.default;
  } catch {
    // Not installed in node_modules.
  }
  try {
    const mod = await import('ffprobe-static');
    const candidate = mod?.default?.path || mod?.path || '';
    if (candidate && existsSync(candidate)) ffprobe = candidate;
  } catch {
    // Not installed in node_modules.
  }
  if (!ffmpeg) {
    const fallback = path.join(ROOT, 'node_modules', 'ffmpeg-static', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
    if (existsSync(fallback)) ffmpeg = fallback;
  }
  if (!ffprobe) {
    const fallback = path.join(ROOT, 'node_modules', 'ffprobe-static', 'bin', process.platform, process.arch, process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');
    if (existsSync(fallback)) ffprobe = fallback;
  }
  return { ffmpeg, ffprobe };
}

test('parseSceneShowinfo extracts sorted unique positive pts_time timestamps', () => {
  const stderr = [
    '[Parsed_showinfo_1 @ 000001] n:   0 pts:      0 pts_time:0       pos: 100 fmt:yuv420p',
    '[Parsed_showinfo_1 @ 000001] n:   1 pts:  24576 pts_time:5.5     fmt:yuv420p',
    '[Parsed_showinfo_1 @ 000001] n:   2 pts:  10240 pts_time:2.125   fmt:yuv420p',
    '[Parsed_showinfo_1 @ 000001] n:   3 pts:  10240 pts_time:2.125   fmt:yuv420p',
    '[Parsed_ashowinfo_2 @ 000001] n: 0 pts:  99999 pts_time:9.99    fmt:fltp',
    '[Parsed_showinfo_1 @ 000001] n:   4 pts:  -100  pts_time:-1.5    fmt:yuv420p',
    '[Parsed_showinfo_1 @ 000001] n:   5 pts:  N/A   pts_time:N/A     fmt:yuv420p',
  ].join('\n');

  assert.deepEqual(parseSceneShowinfo(stderr), [2.125, 5.5]);
  assert.deepEqual(parseSceneShowinfo(''), []);
  assert.deepEqual(parseSceneShowinfo(null), []);
});

test('buildPacingBreakdown computes sequential shots and classifies pace accurately', () => {
  const fast = buildPacingBreakdown({
    cuts: [4.2, 2.0, 2.0, 6.0, 12.0, -1],
    duration: 8.0,
    fileName: 'reel.mp4',
  });
  assert.equal(fast.fileName, 'reel.mp4');
  assert.equal(fast.shotCount, 4);
  assert.equal(fast.duration, 8);
  assert.equal(fast.avgShotSec, 2);
  assert.equal(fast.minShotSec, 1.8);
  assert.equal(fast.maxShotSec, 2.2);
  assert.equal(fast.paceLabel, 'Fast / Social');
  assert.deepEqual(fast.shots, [
    { index: 1, label: 'S01', start: 0, end: 2, length: 2 },
    { index: 2, label: 'S02', start: 2, end: 4.2, length: 2.2 },
    { index: 3, label: 'S03', start: 4.2, end: 6, length: 1.8 },
    { index: 4, label: 'S04', start: 6, end: 8, length: 2 },
  ]);

  const mediumLow = buildPacingBreakdown({ cuts: [2.5], duration: 5.0 });
  assert.equal(mediumLow.avgShotSec, 2.5);
  assert.equal(mediumLow.paceLabel, 'Medium / Narrative');

  const mediumHigh = buildPacingBreakdown({ cuts: [5.5], duration: 11.0 });
  assert.equal(mediumHigh.avgShotSec, 5.5);
  assert.equal(mediumHigh.paceLabel, 'Medium / Narrative');

  const slow = buildPacingBreakdown({ cuts: [7.0], duration: 15.0 });
  assert.equal(slow.avgShotSec, 7.5);
  assert.equal(slow.paceLabel, 'Slow / Contemplative');

  const singleShot = buildPacingBreakdown({ cuts: [], duration: 4.5, fileName: 'single.mov' });
  assert.equal(singleShot.shotCount, 1);
  assert.deepEqual(singleShot.shots, [{ index: 1, label: 'S01', start: 0, end: 4.5, length: 4.5 }]);

  const empty = buildPacingBreakdown({ cuts: [1], duration: 0 });
  assert.equal(empty.shotCount, 0);
  assert.equal(empty.paceLabel, 'Unknown');
  assert.deepEqual(empty.shots, []);
});

test('formatBreakdownBrief formats a Story-ready plain-English pacing brief', () => {
  const breakdown = buildPacingBreakdown({
    cuts: [2.1, 5.2],
    duration: 8.4,
    fileName: 'trailer.mp4',
  });
  const brief = formatBreakdownBrief(breakdown);
  assert.match(brief, /trailer\.mp4/);
  assert.match(brief, /Duration: 8\.4s/);
  assert.match(brief, /Shots: 3/);
  assert.match(brief, /Avg shot: 2\.8s \(range 2\.1-3\.2s\)/);
  assert.match(brief, /Medium \/ Narrative/);
  assert.match(brief, /S01 0\.0-2\.1s/);
  assert.match(brief, /S02 2\.1-5\.2s/);
  assert.match(brief, /S03 5\.2-8\.4s/);
  assert.match(formatBreakdownBrief(null), /No pacing breakdown/);
});

test('clampSceneThreshold and sensitivity presets stay bounded in [0.1, 0.9]', () => {
  assert.equal(clampSceneThreshold(undefined), 0.35);
  assert.equal(clampSceneThreshold('bad'), 0.35);
  assert.equal(clampSceneThreshold(0.01), 0.1);
  assert.equal(clampSceneThreshold(0.99), 0.9);
  assert.deepEqual(
    VIDEO_BREAKDOWN_SENSITIVITIES.map((s) => [s.id, s.threshold]),
    [['sensitive', 0.25], ['normal', 0.35], ['major', 0.5]],
  );
});

test('analyzeReferenceVideo rejects empty, UNC, bad-extension, missing, and aborted requests', async () => {
  await assert.rejects(analyzeReferenceVideo(''), /Choose a reference video/);
  await assert.rejects(analyzeReferenceVideo('   '), /Choose a reference video/);
  await assert.rejects(analyzeReferenceVideo('\\\\server\\share\\clip.mp4'), /Network paths/);
  await assert.rejects(analyzeReferenceVideo('//server/share/clip.mp4'), /Network paths/);
  await assert.rejects(analyzeReferenceVideo('\\\\?\\UNC\\server\\share\\clip.mp4'), /Network paths/);

  const tmp = mkdtempSync(path.join(os.tmpdir(), 'vb-val-'));
  try {
    const txt = path.join(tmp, 'notes.txt');
    writeFileSync(txt, 'hello');
    await assert.rejects(analyzeReferenceVideo(txt), /supported video file/);
    await assert.rejects(analyzeReferenceVideo(path.join(tmp, 'missing.mp4')), /could not be found/);

    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      analyzeReferenceVideo(path.join(tmp, 'any.MOV'), { signal: controller.signal }),
      (err) => err?.name === 'AbortError',
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

const tools = await resolveStaticTools();

test(
  'analyzeReferenceVideo detects scene cut on synthetic two-tone video and generates contact-sheet.png',
  { skip: (!tools.ffmpeg || !tools.ffprobe) && 'ffmpeg-static / ffprobe-static not present' },
  async () => {
    const folder = mkdtempSync(path.join(os.tmpdir(), 'vb-int-'));
    try {
      const clip = path.join(folder, 'TwoTone.MP4');
      const outDir = path.join(folder, 'sheets');

      // 2.0s black followed by 2.0s white -> clear scene cut at t = 2.0s
      execFileSync(tools.ffmpeg, [
        '-hide_banner', '-loglevel', 'error',
        '-f', 'lavfi', '-i', 'color=black:s=320x180:r=12:d=2',
        '-f', 'lavfi', '-i', 'color=white:s=320x180:r=12:d=2',
        '-filter_complex', '[0][1]concat=n=2:v=1[v]',
        '-map', '[v]', '-pix_fmt', 'yuv420p', clip,
      ]);

      const res = await analyzeReferenceVideo(clip, {
        ffmpeg: tools.ffmpeg,
        ffprobe: tools.ffprobe,
        outDir,
        threshold: 0.35,
        maxThumbs: 8,
      });

      assert.equal(res.file, clip);
      assert.equal(res.fileName, 'TwoTone.MP4');
      assert.ok(Math.abs(res.duration - 4) < 0.25, `expected duration ~4s, got ${res.duration}`);
      assert.equal(res.shotCount, 2);
      assert.equal(res.shots[0].label, 'S01');
      assert.equal(res.shots[1].label, 'S02');
      assert.ok(Math.abs(res.shots[0].end - 2) < 0.25, `expected cut near 2s, got ${res.shots[0].end}`);
      assert.equal(res.paceLabel, 'Fast / Social');
      assert.equal(res.contactSheet, path.join(outDir, 'contact-sheet.png'));
      assert.ok(statSync(res.contactSheet).size > 500);
      const header = readFileSync(res.contactSheet).subarray(0, 4);
      assert.deepEqual([...header], [0x89, 0x50, 0x4e, 0x47]);

      // Contact sheet failure fallback: pass an existing regular file as outDir so contact-sheet creation fails gracefully.
      const blockedOutDir = path.join(folder, 'not-a-directory');
      writeFileSync(blockedOutDir, 'blocker');
      const fallback = await analyzeReferenceVideo(clip, {
        ffmpeg: tools.ffmpeg,
        ffprobe: tools.ffprobe,
        outDir: blockedOutDir,
        threshold: 0.35,
      });
      assert.equal(fallback.shotCount, 2);
      assert.equal(fallback.contactSheet, '');
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  },
);

test('VideoBreakdownModal.jsx compiles cleanly and follows Studio UI conventions', async () => {
  const modalPath = path.join(ROOT, 'src', 'VideoBreakdownModal.jsx');
  const source = readFileSync(modalPath, 'utf8');

  const tr = await transform(source, {
    loader: 'jsx',
    jsx: 'automatic',
    format: 'esm',
    target: 'es2022',
    sourcefile: 'src/VideoBreakdownModal.jsx',
  });
  assert.equal(tr.warnings.length, 0);
  assert.match(tr.code, /(?:export\s+default\s+|\bas\s+default\b)/);

  const bd = await build({
    entryPoints: [modalPath],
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

  const guardIdx = source.indexOf('if (!visible) return null;');
  assert.ok(guardIdx > 0);
  assert.doesNotMatch(source.slice(guardIdx), /\buse(State|Effect|Memo|Ref|Callback|LayoutEffect)\s*\(/);

  const selectTags = source.match(/<select\b[\s\S]*?>/g) || [];
  for (const tag of selectTags) {
    assert.doesNotMatch(tag, /\bbackground\s*:/);
  }
  assert.ok(source.includes('.video-breakdown-') || source.includes('video-breakdown-'));
  assert.match(source, /var\(--st-/);
  assert.doesNotMatch(source, /dangerouslySetInnerHTML|\beval\s*\(|https?:\/\//i);
});
