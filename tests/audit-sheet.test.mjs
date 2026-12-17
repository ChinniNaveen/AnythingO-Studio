import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { auditBoard, auditCut } from '../src/film-audit.mjs';
import { buildAuditSheets, probeMediaDimensions, resolveFfmpeg, sheetLayout } from '../electron/audit-sheet.mjs';

const MAX_SHEET_BYTES = Math.floor(4.5 * 1024 * 1024);

async function makeFixtures(dir) {
  const ffmpeg = await resolveFfmpeg();
  assert.ok(ffmpeg, 'ffmpeg must resolve');

  const wideClip = path.join(dir, 'clip-wide.mp4');
  const tallClip = path.join(dir, 'clip-tall.mp4');
  const stillOne = path.join(dir, 'still-one.png');
  const stillTwo = path.join(dir, 'still-two.jpg');
  const castImg = path.join(dir, 'cast-meera.png');

  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=#2563eb:s=320x180:d=2:r=24', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', wideClip]);
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=#16a34a:s=180x320:d=2:r=24', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', tallClip]);
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=#eab308:s=320x180:d=1', '-frames:v', '1', stillOne]);
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=#9333ea:s=320x180:d=1', '-frames:v', '1', stillTwo]);
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=#f97316:s=256x256:d=1', '-frames:v', '1', castImg]);

  return { ffmpeg, wideClip, tallClip, stillOne, stillTwo, castImg };
}

test('probeMediaDimensions returns natural dimensions and ignores missing files', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'audit-probe-'));
  try {
    const { ffmpeg, wideClip, tallClip, stillOne } = await makeFixtures(dir);
    const dims = await probeMediaDimensions(ffmpeg, [wideClip, tallClip, stillOne, path.join(dir, 'does-not-exist.mp4')]);
    assert.deepEqual(dims[wideClip], { width: 320, height: 180 });
    assert.deepEqual(dims[tallClip], { width: 180, height: 320 });
    assert.deepEqual(dims[stillOne], { width: 320, height: 180 });
    assert.equal(dims[path.join(dir, 'does-not-exist.mp4')], undefined);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('buildAuditSheets generates 1-page cut sheet (1920px wide, <4.5MB), handles special chars & missing frames, and archives prior audits', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'audit-sheet-1p-'));
  try {
    const { ffmpeg, wideClip, tallClip, stillOne, castImg } = await makeFixtures(dir);
    const outDir = path.join(dir, 'audit-out');
    const missingClip = path.join(dir, 'missing-clip.mp4');

    const mediaDims = await probeMediaDimensions(ffmpeg, [wideClip, tallClip, stillOne]);
    const cut = {
      title: "Meera's Night: 100% Test",
      size: { w: 1920, h: 1080 },
      lanes: [
        {
          id: 'video',
          kind: 'video',
          items: [
            { id: 'v1', start: 0, length: 2, path: wideClip, emotion: 'calm' },
            { id: 'v2', start: 2, length: 2, path: tallClip, emotion: 'tense' }, // shape mismatch
            { id: 'v3', start: 4, length: 2.5, path: stillOne, emotion: 'alert' }, // static hold warn
            { id: 'v4', start: 6.5, length: 2, path: missingClip, emotion: 'fear' }, // missing frame placeholder
          ],
        },
        {
          id: 'dialogue',
          kind: 'sound',
          role: 'voice',
          items: [
            { id: 'd1', start: 0, length: 1.5, follows: 'v1', text: "Wait: don't run 100% yet!" },
          ],
        },
      ],
    };

    const audit = auditCut(cut, {
      mediaDims,
      missingFiles: [missingClip],
      castRefs: [{ name: "Meera's Ref", image: castImg }],
    });

    const built = await buildAuditSheets(audit, {
      ffmpeg,
      outputDir: outDir,
      baseName: 'trailer',
    });

    assert.equal(built.sheets.length, 1);
    assert.equal(built.sheets[0].width, 1920);
    assert.ok(existsSync(built.sheets[0].file));
    assert.ok(existsSync(built.jsonFile));
    assert.ok(built.sheets[0].bytes > 5000 && built.sheets[0].bytes < MAX_SHEET_BYTES);

    const probed = await probeMediaDimensions(ffmpeg, [built.sheets[0].file]);
    assert.equal(probed[built.sheets[0].file]?.width, 1920);

    const sidecar = JSON.parse(await readFile(built.jsonFile, 'utf8'));
    assert.equal(sidecar.mode, 'cut');
    assert.equal(sidecar.sheets.length, 1);

    // Run a second time without overwrite -> previous JPG & JSON are non-destructively archived!
    const built2 = await buildAuditSheets(audit, {
      ffmpeg: async (args) => {
        // Verify async runner function contract works too!
        const { execFile } = await import('node:child_process');
        return new Promise((resolve, reject) => {
          execFile(ffmpeg, args, { windowsHide: true, maxBuffer: 64 * 1024 * 1024 }, (err, _o, stderr) => {
            if (err) reject(Object.assign(err, { stderr: String(stderr || '') }));
            else resolve(String(stderr || ''));
          });
        });
      },
      fontFile: () => path.resolve(import.meta.dirname, '../src/fonts/Inter-SemiBold.ttf'),
      outputDir: outDir,
      baseName: 'trailer',
      overwrite: false,
    });

    assert.equal(built2.archived.length, 2);
    const files = await readdir(outDir);
    assert.ok(files.some((f) => /^trailer-audit-prev-.*\.json$/.test(f)));
    assert.ok(files.some((f) => /^trailer-audit-prev-.*-p01\.jpg$/.test(f)));
    assert.ok(files.includes('trailer-audit.json'));
    assert.ok(files.includes('trailer-audit-p01.jpg'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('buildAuditSheets creates balanced 2-page (25 beats) and 3-page (43 beats) 1920px sheets', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'audit-sheet-multi-'));
  try {
    const { ffmpeg, stillOne, stillTwo, wideClip } = await makeFixtures(dir);
    const out2 = path.join(dir, 'two-page');
    const out3 = path.join(dir, 'three-page');

    const makeBoard = (count) => ({
      name: `Board-${count}`,
      shape: 'wide',
      shots: Array.from({ length: count }, (_, idx) => ({
        id: `1.${idx + 1}`,
        number: `1.${idx + 1}`,
        scene: '1',
        title: `Shot ${idx + 1}`,
        duration: 1.2,
        start: idx % 2 === 0 ? stillOne : stillTwo,
        picked: idx % 5 === 0 ? wideClip : (idx % 2 === 0 ? stillOne : stillTwo),
        emotion: idx % 2 === 0 ? 'calm' : 'tense',
      })),
    });

    const audit25 = auditBoard(makeBoard(25));
    const built25 = await buildAuditSheets(audit25, { ffmpeg, outputDir: out2, baseName: 'film25' });
    assert.equal(built25.sheets.length, 2);
    assert.deepEqual(built25.sheets.map((s) => s.count), [16, 9]);
    for (const sheet of built25.sheets) {
      assert.equal(sheet.width, 1920);
      const st = await stat(sheet.file);
      assert.ok(st.size < MAX_SHEET_BYTES);
    }

    const audit43 = auditBoard(makeBoard(43));
    const built43 = await buildAuditSheets(audit43, { ffmpeg, outputDir: out3, baseName: 'film43' });
    assert.equal(built43.sheets.length, 3);
    assert.deepEqual(built43.sheets.map((s) => s.count), [16, 16, 11]);
    for (const sheet of built43.sheets) {
      assert.equal(sheet.width, 1920);
      const st = await stat(sheet.file);
      assert.ok(st.size < MAX_SHEET_BYTES);
      const dims = await probeMediaDimensions(ffmpeg, [sheet.file]);
      assert.equal(dims[sheet.file]?.width, 1920);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('sheetLayout and buildAuditSheets use 5-col 9:16 portrait tiles for tall shape', async () => {
  const tall = sheetLayout('tall');
  assert.equal(tall.cols, 5);
  assert.equal(tall.frameW, 340);
  assert.equal(tall.frameH, 604);
  assert.equal(tall.marginX * 2 + tall.cols * tall.cardW + (tall.cols - 1) * tall.colGap, 1920);

  const dir = await mkdtemp(path.join(tmpdir(), 'audit-sheet-tall-'));
  try {
    const { ffmpeg, tallClip } = await makeFixtures(dir);
    const outDir = path.join(dir, 'tall-out');
    const tallCut = {
      title: 'Tall Short',
      size: { w: 1080, h: 1920 },
      lanes: [{
        id: 'video',
        kind: 'video',
        items: Array.from({ length: 6 }, (_, i) => ({
          id: `t${i + 1}`,
          start: i * 2,
          length: 2,
          path: tallClip,
          emotion: i % 2 === 0 ? 'calm' : 'tense',
        })),
      }],
    };
    const audit = auditCut(tallCut);
    assert.equal(audit.shape, 'tall');
    const built = await buildAuditSheets(audit, { ffmpeg, outputDir: outDir, baseName: 'tall-short' });
    assert.equal(built.sheets.length, 1);
    assert.equal(built.pagination.cols, 5);
    assert.equal(built.pagination.pages[0].rows, 2);
    assert.equal(built.sheets[0].width, 1920);
    assert.ok(built.sheets[0].height > 1200);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
