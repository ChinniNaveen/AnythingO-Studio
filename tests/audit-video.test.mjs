import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { auditBoard, auditCut } from '../src/film-audit.mjs';
import { resolveFfmpeg } from '../electron/audit-sheet.mjs';
import { buildAuditVideo } from '../electron/audit-video.mjs';

async function resolveFfprobe() {
  try {
    const mod = await import('ffprobe-static');
    const p = mod?.default?.path || mod?.path;
    if (p && existsSync(p)) return p;
  } catch { /* ignore */ }
  return 'ffprobe';
}

function probeJson(ffprobe, file) {
  const out = execFileSync(ffprobe, ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', file], {
    encoding: 'utf8',
    windowsHide: true,
  });
  return JSON.parse(out);
}

async function makeFixtures(dir) {
  const ffmpeg = await resolveFfmpeg();
  const ffprobe = await resolveFfprobe();

  const imgStart = path.join(dir, 'shot1-start.png');
  const imgBetween = path.join(dir, 'shot1-mid.png');
  const imgEnd = path.join(dir, 'shot1-end.png');
  const imgTwo = path.join(dir, 'shot2-start.png');
  const clipA = path.join(dir, 'clip-a.mp4');
  const clipB = path.join(dir, 'clip-b.mp4');
  const voiceWav = path.join(dir, 'voice.wav');
  const musicWav = path.join(dir, 'music.wav');

  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=#2563eb:s=640x360:d=1', '-frames:v', '1', imgStart]);
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=#0ea5e9:s=640x360:d=1', '-frames:v', '1', imgBetween]);
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=#1d4ed8:s=640x360:d=1', '-frames:v', '1', imgEnd]);
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=#16a34a:s=640x360:d=1', '-frames:v', '1', imgTwo]);
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=#eab308:s=640x360:d=2:r=24', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', clipA]);
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=#9333ea:s=640x360:d=2:r=24', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', clipB]);
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-ar', '44100', '-ac', '1', voiceWav]);
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=5', '-ar', '44100', '-ac', '2', musicWav]);

  return { ffmpeg, ffprobe, imgStart, imgBetween, imgEnd, imgTwo, clipA, clipB, voiceWav, musicWav };
}

test('buildAuditVideo renders multi-picture Board audit MP4 with mixed audio and clean metadata', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'audit-vid-board-'));
  try {
    const { ffmpeg, ffprobe, imgStart, imgBetween, imgEnd, imgTwo, voiceWav, musicWav } = await makeFixtures(dir);
    const outDir = path.join(dir, 'out');

    const board = {
      name: "Meera's Story",
      shape: 'wide',
      shots: [
        {
          id: '1.1',
          number: '1.1',
          scene: '1',
          title: 'Arrival',
          duration: 3,
          start: imgStart,
          between: [imgBetween],
          end: imgEnd,
          emotion: 'tense',
          dialogue: "Wait: don't open that door yet!",
          audio: [voiceWav],
        },
        {
          id: '1.2',
          number: '1.2',
          scene: '1',
          title: 'Hallway',
          duration: 2,
          start: imgTwo,
          emotion: 'alert',
        },
      ],
    };

    const audit = auditBoard(board, { filmRoot: dir });
    assert.deepEqual(audit.beats[0].frames, [imgStart, imgBetween, imgEnd]);
    assert.deepEqual(audit.beats[0].audioFiles, [voiceWav]);

    const res = await buildAuditVideo(audit, {
      ffmpeg,
      ffprobe,
      outputDir: outDir,
      baseName: 'board-test',
      audioTracks: [
        { file: voiceWav, start: 0.2, role: 'voice' },
        { file: musicWav, start: 0, role: 'music' },
      ],
    });

    assert.ok(existsSync(res.file));
    assert.equal(res.width, 1280);
    assert.equal(res.height, 720);
    assert.equal(res.fps, 24);
    assert.equal(res.hasAudio, true);
    assert.equal(res.audioTrackCount, 2);
    assert.equal(res.segmentCount, 4); // 3 frames on shot 1.1 + 1 frame on shot 1.2
    assert.equal(res.archivedPrevious, null);
    assert.ok(res.bytes > 5000);
    assert.ok(res.duration >= 4.5 && res.duration <= 5.5);

    const probed = probeJson(ffprobe, res.file);
    const videoStream = probed.streams.find((s) => s.codec_type === 'video');
    const audioStream = probed.streams.find((s) => s.codec_type === 'audio');
    assert.equal(videoStream?.width, 1280);
    assert.equal(videoStream?.height, 720);
    assert.equal(audioStream?.codec_name, 'aac');

    const tags = probed.format?.tags || {};
    assert.equal(tags.prompt, undefined);
    assert.equal(tags.workflow, undefined);
    assert.equal(tags.comment, undefined);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('buildAuditVideo renders Cut audit MP4 with TIMELINE GAP slate and silent AAC fallback when no audio tracks exist', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'audit-vid-cut-'));
  try {
    const { ffmpeg, ffprobe, clipA, clipB } = await makeFixtures(dir);
    const outDir = path.join(dir, 'out');

    const cut = {
      title: 'Gap Cut',
      size: { w: 1920, h: 1080 },
      lanes: [{
        id: 'video',
        kind: 'video',
        items: [
          { id: 'v1', start: 0.5, length: 1.5, path: clipA, emotion: 'calm' },
          { id: 'v2', start: 2.5, length: 1.5, path: clipB, emotion: 'tense' },
        ],
      }],
    };

    const audit = auditCut(cut);
    assert.deepEqual(audit.beats[0].frames, [clipA]);

    const res = await buildAuditVideo(audit, {
      ffmpeg,
      ffprobe,
      outputDir: outDir,
      baseName: 'cut-gap',
      audioTracks: [{ file: path.join(dir, 'missing-audio.wav'), start: 0, role: 'voice' }],
    });

    assert.ok(existsSync(res.file));
    assert.equal(res.hasAudio, false);
    assert.equal(res.audioTrackCount, 0);
    assert.equal(res.segmentCount, 4); // leading gap (0.5s) + v1 (1.5s) + mid gap (0.5s) + v2 (1.5s)
    assert.ok(res.duration >= 3.8 && res.duration <= 4.3);

    const probed = probeJson(ffprobe, res.file);
    const audioStream = probed.streams.find((s) => s.codec_type === 'audio');
    assert.equal(audioStream?.codec_name, 'aac');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('buildAuditVideo non-destructively archives existing MP4 when overwrite is false', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'audit-vid-archive-'));
  try {
    const { ffmpeg, ffprobe, imgStart } = await makeFixtures(dir);
    const outDir = path.join(dir, 'out');
    const audit = auditBoard({
      name: 'Archive Test',
      shots: [{ id: '1.1', number: '1.1', duration: 1.5, start: imgStart, emotion: 'calm' }],
    });

    const first = await buildAuditVideo(audit, { ffmpeg, ffprobe, outputDir: outDir, baseName: 'arch' });
    assert.equal(first.archivedPrevious, null);
    const firstStat = await stat(first.file);
    assert.ok(firstStat.size > 0);

    const second = await buildAuditVideo(audit, {
      ffmpeg: async (args) => {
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
      baseName: 'arch',
      overwrite: false,
    });

    assert.ok(second.archivedPrevious);
    assert.ok(existsSync(second.archivedPrevious));
    assert.ok(existsSync(second.file));
    const files = await readdir(outDir);
    assert.ok(files.some((f) => /^arch-audit-preview-prev-.*\.mp4$/.test(f)));
    assert.ok(files.includes('arch-audit-preview.mp4'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
