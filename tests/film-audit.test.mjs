import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import {
  FLAT_EMOTION_RUN,
  OVER_TRIM_TOLERANCE_SEC,
  STATIC_HOLD_ERROR_SEC,
  STATIC_HOLD_WARN_SEC,
  STATIC_SHARE_ERROR_RATIO,
  TIMELINE_GAP_ERROR_SEC,
  WORDS_PER_5S_MAX,
  auditBoard,
  auditCut,
  planAuditPages,
} from '../src/film-audit.mjs';

test('threshold constants match the audit contract', () => {
  assert.equal(STATIC_HOLD_WARN_SEC, 1.5);
  assert.equal(STATIC_HOLD_ERROR_SEC, 4.0);
  assert.equal(STATIC_SHARE_ERROR_RATIO, 0.15);
  assert.equal(TIMELINE_GAP_ERROR_SEC, 0.04);
  assert.equal(OVER_TRIM_TOLERANCE_SEC, 0.05);
  assert.equal(WORDS_PER_5S_MAX, 12);
  assert.equal(FLAT_EMOTION_RUN, 4);
});

test('planAuditPages handles 0, 1-20, 21-40, 41-60, >60, single, and maxPerSheet', () => {
  const empty = planAuditPages(0);
  assert.equal(empty.totalPages, 1);
  assert.deepEqual(empty.pages, [{ page: 1, startIndex: 0, endIndex: 0, count: 0, cols: 4, rows: 1 }]);

  const p1 = planAuditPages(20);
  assert.equal(p1.totalPages, 1);
  assert.equal(p1.perSheet, 20);
  assert.deepEqual(p1.pages, [{ page: 1, startIndex: 0, endIndex: 20, count: 20, cols: 4, rows: 5 }]);

  const p21 = planAuditPages(21);
  assert.equal(p21.totalPages, 2);
  assert.equal(p21.perSheet, 12);
  assert.deepEqual(p21.pages.map((p) => p.count), [12, 9]);

  const p40 = planAuditPages(40);
  assert.equal(p40.totalPages, 2);
  assert.equal(p40.perSheet, 20);
  assert.deepEqual(p40.pages.map((p) => p.count), [20, 20]);

  const p43 = planAuditPages(43);
  assert.equal(p43.totalPages, 3);
  assert.equal(p43.perSheet, 16);
  assert.deepEqual(p43.pages.map((p) => p.count), [16, 16, 11]);

  const p55 = planAuditPages(55);
  assert.equal(p55.totalPages, 3);
  assert.equal(p55.perSheet, 20);
  assert.deepEqual(p55.pages.map((p) => p.count), [20, 20, 15]);

  const p65 = planAuditPages(65);
  assert.equal(p65.totalPages, 4);
  assert.equal(p65.perSheet, 20);
  assert.deepEqual(p65.pages.map((p) => p.count), [20, 20, 20, 5]);

  const single = planAuditPages(43, { single: true });
  assert.equal(single.totalPages, 1);
  assert.deepEqual(single.pages, [{ page: 1, startIndex: 0, endIndex: 43, count: 43, cols: 4, rows: 11 }]);

  const clampedLow = planAuditPages(10, { maxPerSheet: 1 });
  assert.equal(clampedLow.perSheet, 4);
  assert.deepEqual(clampedLow.pages.map((p) => p.count), [4, 4, 2]);

  const clampedHigh = planAuditPages(70, { maxPerSheet: 100 });
  assert.equal(clampedHigh.perSheet, 60);
  assert.deepEqual(clampedHigh.pages.map((p) => p.count), [60, 10]);
});

test('auditBoard passing clean board returns UNIQUE PASS, scene filter, and excludes CUT/editOnly from missing_frame', () => {
  const board = {
    name: 'Night Walk',
    shape: 'wide',
    cast: [{ name: 'Meera', image: 'D:/Film/02-look/meera.png' }],
    shots: [
      { id: '1.1', number: '1.1', scene: '1', title: 'Door', duration: 4, start: '03-stills/s1.png', picked: '06-video/s1.mp4', emotion: 'calm' },
      { id: '1.2', number: '1.2', scene: '1', title: 'Cut Out', mark: 'CUT', duration: 5 },
      { id: '1.3', number: '1.3', scene: '1', title: 'Title Card', editOnly: true, duration: 2, start: '', emotion: 'tense' },
      { id: '2.1', number: '2.1', scene: '2', title: 'Street', duration: 6, start: '03-stills/s2.png', picked: '06-video/s2.mp4', emotion: 'alert' },
    ],
  };

  const scene1 = auditBoard(board, { scene: '1', filmRoot: 'D:/Film' });
  assert.equal(scene1.mode, 'board');
  assert.equal(scene1.shape, 'wide');
  assert.equal(scene1.resolution, '1920x1080');
  assert.equal(scene1.totalBeats, 2); // 1.2 CUT excluded; 1.1 and 1.3 included
  assert.equal(scene1.beats[0].start, 0);
  assert.equal(scene1.beats[0].end, 4);
  assert.equal(scene1.beats[1].start, 4);
  assert.equal(scene1.beats[1].end, 6);
  assert.equal(scene1.issues.filter((i) => i.checkId === 'missing_frame').length, 0);

  const clean = auditBoard({
    name: 'Clean Film',
    shape: 'tall',
    shots: [
      { id: '1.1', number: '1.1', scene: '1', title: 'A', duration: 4, start: 's1.png', picked: 'v1.mp4', emotion: 'calm' },
      { id: '1.2', number: '1.2', scene: '1', title: 'B', duration: 5, start: 's2.png', picked: 'v2.mp4', emotion: 'joy' },
    ],
  });
  assert.equal(clean.ok, true);
  assert.equal(clean.shape, 'tall');
  assert.equal(clean.resolution, '1080x1920');
  assert.equal(clean.uniqueMedia, 2);
  assert.equal(clean.repeatCount, 0);
  assert.equal(clean.statusPill, '2/2 UNIQUE PASS');
});

test('repeat_adjacent catches back-to-back repeats across path formats even with fit.mode === custom', () => {
  const cut = {
    size: { w: 1920, h: 1080 },
    lanes: [{
      id: 'video',
      kind: 'video',
      items: [
        { id: 'v1', start: 0, length: 3, path: 'D:\\Film\\06-video\\ClipA.mp4', emotion: 'calm' },
        { id: 'v2', start: 3, length: 3, path: '06-video/clipa.mp4', fit: { mode: 'custom', x: 0.4, y: 0.5, zoom: 1.4 }, intentionalRepeat: true, emotion: 'tense' },
      ],
    }],
  };

  const res = auditCut(cut, { filmRoot: 'D:/Film' });
  assert.equal(res.ok, false);
  assert.equal(res.uniqueMedia, 1);
  assert.equal(res.repeatCount, 1);
  assert.equal(res.counts.error, 1);
  const issue = res.issues.find((i) => i.checkId === 'repeat_adjacent');
  assert.ok(issue);
  assert.equal(issue.severity, 'error');
  assert.equal(issue.badge, 'REPEAT');
  assert.equal(issue.beatIndex, 2);
  assert.ok(res.beats[1].badges.includes('REPEAT'));
  assert.equal(res.beats[1].status, 'error');
});

test('repeat_adjacent allows clean split continuations but still flags overlapping or still repeats', () => {
  const splitCut = {
    size: { w: 1920, h: 1080 },
    lanes: [{
      id: 'video',
      kind: 'video',
      items: [
        { id: 'v1', start: 0, length: 2, in: 0, path: 'D:/Film/06-video/walk.mp4', emotion: 'calm' },
        { id: 'v2', start: 2, length: 3, in: 2, path: 'D:/Film/06-video/walk.mp4', emotion: 'tense' },
        { id: 'v3', start: 5, length: 2, in: 1, speed: 1.5, path: 'D:/Film/06-video/run.mp4', emotion: 'joy' },
        { id: 'v4', start: 7, length: 2, in: 4, speed: 1, path: 'D:/Film/06-video/run.mp4', emotion: 'relief' },
      ],
    }],
  };
  const cleanRes = auditCut(splitCut, { filmRoot: 'D:/Film' });
  assert.equal(cleanRes.ok, true);
  assert.equal(cleanRes.counts.error, 0);
  assert.equal(cleanRes.repeatCount, 0);
  assert.equal(cleanRes.issues.filter((i) => i.checkId === 'repeat_adjacent' || i.checkId === 'repeat_later').length, 0);

  const overlapCut = {
    size: { w: 1920, h: 1080 },
    lanes: [{
      id: 'video',
      kind: 'video',
      items: [
        { id: 'v1', start: 0, length: 3, in: 0, path: 'D:/Film/06-video/walk.mp4', emotion: 'calm' },
        { id: 'v2', start: 3, length: 3, in: 1, path: 'D:/Film/06-video/walk.mp4', emotion: 'tense' },
      ],
    }],
  };
  const overlapRes = auditCut(overlapCut, { filmRoot: 'D:/Film' });
  assert.equal(overlapRes.ok, false);
  assert.equal(overlapRes.issues.filter((i) => i.checkId === 'repeat_adjacent').length, 1);

  const stillCut = {
    size: { w: 1920, h: 1080 },
    lanes: [{
      id: 'video',
      kind: 'video',
      items: [
        { id: 's1', start: 0, length: 1, in: 0, path: 'D:/Film/05-stills/frame.png', emotion: 'calm' },
        { id: 's2', start: 1, length: 1, in: 1, path: 'D:/Film/05-stills/frame.png', emotion: 'tense' },
      ],
    }],
  };
  const stillRes = auditCut(stillCut, { filmRoot: 'D:/Film' });
  assert.equal(stillRes.issues.filter((i) => i.checkId === 'repeat_adjacent').length, 1);
});

test('repeat_later warns on non-adjacent reuse and respects intentionalRepeat', () => {
  const baseItems = [
    { id: 'v1', start: 0, length: 2, path: 'a.mp4', emotion: 'a' },
    { id: 'v2', start: 2, length: 2, path: 'b.mp4', emotion: 'b' },
    { id: 'v3', start: 4, length: 2, path: 'a.mp4', emotion: 'c' },
  ];
  const warned = auditCut({ size: { w: 1920, h: 1080 }, lanes: [{ id: 'video', kind: 'video', items: baseItems }] });
  assert.equal(warned.ok, true);
  assert.equal(warned.counts.warn, 1);
  const issue = warned.issues.find((i) => i.checkId === 'repeat_later');
  assert.equal(issue.badge, 'REUSED');
  assert.equal(issue.beatIndex, 3);
  assert.ok(warned.beats[2].badges.includes('REUSED'));

  const intentional = auditCut({
    size: { w: 1920, h: 1080 },
    lanes: [{
      id: 'video',
      kind: 'video',
      items: [
        baseItems[0],
        baseItems[1],
        { ...baseItems[2], intentionalRepeat: true },
      ],
    }],
  });
  assert.equal(intentional.issues.filter((i) => i.checkId === 'repeat_later').length, 0);
});

test('over_trim catches clips exceeding sourceLength beyond tolerance', () => {
  const cut = {
    size: { w: 1920, h: 1080 },
    lanes: [{
      id: 'video',
      kind: 'video',
      items: [
        { id: 'v1', start: 0, length: 4, in: 1, speed: 1, sourceLength: 5.04, path: 'ok.mp4', emotion: 'a' },
        { id: 'v2', start: 4, length: 3, in: 2, speed: 1.5, sourceLength: 6.0, path: 'bad.mp4', emotion: 'b' }, // 2 + 4.5 = 6.5 > 6.05
      ],
    }],
  };

  const res = auditCut(cut);
  assert.equal(res.ok, false);
  const over = res.issues.filter((i) => i.checkId === 'over_trim');
  assert.equal(over.length, 1);
  assert.equal(over[0].beatIndex, 2);
  assert.equal(over[0].badge, 'OVER-TRIM');
  assert.equal(over[0].severity, 'error');
});

test('static_hold checks 1.5s warn, 4.0s error, and >15% total still share error', () => {
  const cut = {
    size: { w: 1920, h: 1080 },
    lanes: [{
      id: 'video',
      kind: 'video',
      items: [
        { id: 'v1', start: 0, length: 10, path: 'clip1.mp4', emotion: 'a' },
        { id: 'v2', start: 10, length: 2.0, path: 'still1.png', emotion: 'b' }, // warn (>1.5s)
        { id: 'v3', start: 12, length: 4.5, path: 'still2.jpg', emotion: 'c' }, // error (>4.0s); total still 6.5 / 16.5 = 39% -> film error
      ],
    }],
  };

  const res = auditCut(cut);
  assert.equal(res.ok, false);
  assert.equal(res.staticHoldCount, 2);
  assert.equal(res.staticSeconds, 6.5);
  const holds = res.issues.filter((i) => i.checkId === 'static_hold');
  assert.equal(holds.length, 3);
  assert.equal(holds.find((h) => h.beatIndex === 2)?.severity, 'warn');
  assert.equal(holds.find((h) => h.beatIndex === 3)?.severity, 'error');
  assert.equal(holds.find((h) => h.beatIndex === null)?.severity, 'error');
});

test('missing_frame flags board shots without start frame and cut missingFiles', () => {
  const boardRes = auditBoard({
    shots: [
      { id: 's1', number: '1.1', title: 'Missing', duration: 4, start: '', emotion: 'a' },
      { id: 's2', number: '1.2', title: 'OnDiskMissing', duration: 4, start: '03-stills/gone.png', emotion: 'b' },
    ],
  }, { filmRoot: 'D:/Film', missingFiles: ['D:\\Film\\03-stills\\gone.png'] });

  assert.equal(boardRes.ok, false);
  assert.equal(boardRes.issues.filter((i) => i.checkId === 'missing_frame').length, 2);

  const cutRes = auditCut({
    size: { w: 1920, h: 1080 },
    lanes: [{
      id: 'video',
      kind: 'video',
      items: [
        { id: 'v1', start: 0, length: 3, path: 'missing.mp4', emotion: 'a' },
        { id: 'v2', start: 3, length: 3, path: '', emotion: 'b' },
      ],
    }],
  }, { missingFiles: new Set(['missing.mp4']) });
  assert.equal(cutRes.issues.filter((i) => i.checkId === 'missing_frame').length, 2);
});

test('timeline_gap flags opening gap and inter-clip gap > 0.04s', () => {
  const cut = {
    size: { w: 1920, h: 1080 },
    lanes: [{
      id: 'video',
      kind: 'video',
      items: [
        { id: 'v1', start: 0.2, length: 3, path: 'a.mp4', emotion: 'a' },
        { id: 'v2', start: 3.22, length: 3, path: 'b.mp4', emotion: 'b' }, // 0.02s gap -> ok
        { id: 'v3', start: 6.5, length: 3, path: 'c.mp4', emotion: 'c' }, // 0.28s gap -> error
      ],
    }],
  };

  const res = auditCut(cut);
  const gaps = res.issues.filter((i) => i.checkId === 'timeline_gap');
  assert.equal(gaps.length, 2);
  assert.equal(gaps[0].beatIndex, 1);
  assert.equal(gaps[0].start, 0);
  assert.equal(gaps[1].beatIndex, 3);
  assert.equal(gaps[1].badge, 'GAP');
});

test('dialogue_overflow catches dense lines and long audio, but NEVER false-positives on single continuous narration track', () => {
  // Single full-film narration track across 3 short beats -> 0 overflow issues!
  const narratedCut = {
    size: { w: 1920, h: 1080 },
    lanes: [
      {
        id: 'video',
        kind: 'video',
        items: [
          { id: 'v1', start: 0, length: 3, path: 'a.mp4', emotion: 'calm' },
          { id: 'v2', start: 3, length: 3, path: 'b.mp4', emotion: 'alert' },
          { id: 'v3', start: 6, length: 4, path: 'c.mp4', emotion: 'joy' },
        ],
      },
      {
        id: 'dialogue',
        kind: 'sound',
        role: 'voice',
        items: [
          {
            id: 'd1',
            start: 0,
            length: 10,
            path: '05-voice/full-narration.wav',
            text: 'This is a long continuous voiceover narration spanning the entire ten second film cleanly.',
          },
        ],
      },
    ],
  };

  const safeRes = auditCut(narratedCut, { audioDurations: { '05-voice/full-narration.wav': 10 } });
  assert.equal(safeRes.issues.filter((i) => i.checkId === 'dialogue_overflow').length, 0);

  // Beat-aligned dialogue that overflows both words and audio duration
  const tightCut = {
    size: { w: 1920, h: 1080 },
    lanes: [
      {
        id: 'video',
        kind: 'video',
        items: [
          { id: 'v1', start: 0, length: 2, path: 'a.mp4', emotion: 'calm' },
          { id: 'v2', start: 2, length: 4, path: 'b.mp4', emotion: 'tense' },
        ],
      },
      {
        id: 'dialogue',
        kind: 'sound',
        items: [
          { id: 'd1', start: 0, length: 2, follows: 'v1', path: 'line1.wav', text: 'One two three four five six seven eight nine ten' },
          { id: 'd2', start: 2, length: 3, follows: 'v2', path: 'line2.wav', text: 'Short line' },
        ],
      },
    ],
  };

  const overflowRes = auditCut(tightCut, { audioDurations: { 'line1.wav': 2.6, 'line2.wav': 2.5 } });
  const overflows = overflowRes.issues.filter((i) => i.checkId === 'dialogue_overflow');
  assert.equal(overflows.length, 1);
  assert.equal(overflows[0].beatIndex, 1);
  assert.equal(overflows[0].badge, 'OVERFLOW');

  // Board mode word overflow + audio overflow
  const boardRes = auditBoard({
    shots: [
      { id: 's1', number: '1.1', duration: 2, start: 's1.png', picked: 'v1.mp4', emotion: 'tense', dialogue: 'Way too many spoken words crammed into just two seconds of screen time here' },
      { id: 's2', number: '1.2', duration: 3, start: 's2.png', picked: 'v2.mp4', emotion: 'calm', audio: ['05-voice/s2.wav'] },
    ],
  }, { audioDurations: { '05-voice/s2.wav': 3.5 } });
  assert.equal(boardRes.issues.filter((i) => i.checkId === 'dialogue_overflow').length, 2);
});

test('flat_emotion emits one grouped warn per 4+ consecutive identical/missing emotion run', () => {
  const board = {
    shots: [
      { id: 's1', start: 'a.png', picked: '1.mp4', emotion: 'tense' },
      { id: 's2', start: 'b.png', picked: '2.mp4', emotion: 'tense' },
      { id: 's3', start: 'c.png', picked: '3.mp4', emotion: 'tense' },
      { id: 's4', start: 'd.png', picked: '4.mp4', emotion: 'tense' },
      { id: 's5', start: 'e.png', picked: '5.mp4', emotion: 'relief' },
      { id: 's6', start: 'f.png', picked: '6.mp4', emotion: '' },
      { id: 's7', start: 'g.png', picked: '7.mp4', emotion: '' },
      { id: 's8', start: 'h.png', picked: '8.mp4', emotion: '' },
      { id: 's9', start: 'i.png', picked: '9.mp4', emotion: '' },
      { id: 's10', start: 'j.png', picked: '10.mp4', emotion: '' },
    ],
  };

  const res = auditBoard(board);
  const flats = res.issues.filter((i) => i.checkId === 'flat_emotion');
  assert.equal(flats.length, 2);
  assert.equal(flats[0].beatIndex, 1);
  assert.deepEqual(flats[0].beatIndices, [1, 2, 3, 4]);
  assert.equal(flats[1].beatIndex, 6);
  assert.deepEqual(flats[1].beatIndices, [6, 7, 8, 9, 10]);
  for (const idx of [1, 2, 3, 4, 6, 7, 8, 9, 10]) {
    assert.ok(res.beats[idx - 1].badges.includes('FLAT'));
  }
  assert.equal(res.beats[4].badges.includes('FLAT'), false);
});

test('shape_mismatch flags conflicting orientation unless fit.mode is fill or custom', () => {
  const cut = {
    size: { w: 1920, h: 1080 },
    lanes: [{
      id: 'video',
      kind: 'video',
      items: [
        { id: 'v1', start: 0, length: 3, path: 'portrait1.mp4', emotion: 'a' },
        { id: 'v2', start: 3, length: 3, path: 'portrait2.mp4', fit: { mode: 'fill' }, emotion: 'b' },
        { id: 'v3', start: 6, length: 3, path: 'portrait3.mp4', fit: { mode: 'custom', x: 0.5, y: 0.5, zoom: 1.1 }, emotion: 'c' },
      ],
    }],
  };

  const res = auditCut(cut, {
    mediaDims: {
      'portrait1.mp4': { width: 720, height: 1280 },
      'portrait2.mp4': { width: 720, height: 1280 },
      'portrait3.mp4': { width: 720, height: 1280 },
    },
  });
  const shapeErrs = res.issues.filter((i) => i.checkId === 'shape_mismatch');
  assert.equal(shapeErrs.length, 1);
  assert.equal(shapeErrs[0].beatIndex, 1);
  assert.equal(shapeErrs[0].badge, 'SHAPE');

  // Tall board with landscape still
  const tallBoard = auditBoard({
    shape: 'tall',
    shots: [{ id: 's1', start: 'land.png', emotion: 'a' }],
  }, { mediaDims: { 'land.png': { width: 1280, height: 720 } } });
  assert.equal(tallBoard.issues.filter((i) => i.checkId === 'shape_mismatch').length, 1);
});

test('licence_flag detects MiniMax H3 via makers, videoModel, talkRoute, h3Files, h3UsedNotice, and path regex', () => {
  const boardPlanning = auditBoard({
    makers: { h3: 'on' },
    shots: [{ id: 's1', start: 's1.png', picked: 's1.mp4', emotion: 'calm' }],
  });
  const planH3 = boardPlanning.issues.find((i) => i.checkId === 'licence_flag');
  assert.ok(planH3);
  assert.equal(planH3.severity, 'info');
  assert.equal(planH3.badge, 'H3');

  const boardExplicit = auditBoard({
    shots: [
      { id: 's1', start: 's1.png', picked: '06-video/shot_h3_take1.mp4', emotion: 'calm' },
      { id: 's2', start: 's2.png', picked: '06-video/normal.mp4', videoModel: 'h3-picture', emotion: 'tense' },
      { id: 's3', start: 's3.png', picked: '06-video/talk.mp4', talkRoute: 'h3', emotion: 'joy' },
    ],
  });
  const explicitH3 = boardExplicit.issues.filter((i) => i.checkId === 'licence_flag');
  assert.equal(explicitH3.length, 3);
  assert.ok(explicitH3.every((x) => x.severity === 'warn'));

  const cutNotice = auditCut({
    size: { w: 1920, h: 1080 },
    lanes: [{
      id: 'video',
      kind: 'video',
      items: [
        { id: 'v1', start: 0, length: 3, path: '06-video/minimax_clip.mp4', emotion: 'a' },
        { id: 'v2', start: 3, length: 3, path: '06-video/plain.mp4', emotion: 'b' },
      ],
    }],
  }, { h3Files: ['06-video/plain.mp4'] });
  const cutH3 = cutNotice.issues.filter((i) => i.checkId === 'licence_flag');
  assert.equal(cutH3.length, 2);
  assert.ok(cutH3.every((x) => x.severity === 'warn'));
  assert.equal(cutNotice.ok, true);

  // Board enrichment on cut
  const enriched = auditCut({
    size: { w: 1920, h: 1080 },
    lanes: [{ id: 'video', kind: 'video', items: [{ id: 'v1', start: 0, length: 3, path: '06-video/s1.mp4' }] }],
  }, {
    board: {
      shots: [{ id: '1.1', picked: '06-video/s1.mp4', emotion: 'determined', dialogue: 'Let us go.' }],
    },
    h3UsedNotice: true,
  });
  assert.equal(enriched.beats[0].emotion, 'determined');
  assert.equal(enriched.beats[0].shotId, '1.1');
  assert.equal(enriched.issues.find((i) => i.checkId === 'licence_flag')?.severity, 'warn');
});

test('Films tab order places Audit & Preview immediately right of Storyboard and wires inline AuditPreviewView', async () => {
  const { readFile } = await import('node:fs/promises');
  const [filmTabsSrc, filmBoardSrc, auditCssSrc] = await Promise.all([
    readFile(new URL('../src/FilmTabs.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/FilmBoard.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/audit-modal.css', import.meta.url), 'utf8'),
  ]);

  const tabMatches = [...filmTabsSrc.matchAll(/\['([^']+)',\s*'[^']+',\s*'([^']+)'\]/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(tabMatches, [
    ['story', 'Story'],
    ['characters', 'Characters'],
    ['locations', 'Locations'],
    ['board', 'Storyboard'],
    ['audit', 'Audit & Preview'],
    ['progress', 'Progress'],
    ['continuity', 'Continuity'],
  ]);
  assert.match(filmBoardSrc, /view === 'audit'/);
  assert.match(filmBoardSrc, /<AuditPreviewView\b/);
  assert.match(auditCssSrc, /\.app\.film-ui\s+\.audit-view\s+button\.audit-issue-row[\s\S]*?flex:\s*0\s+0\s+auto/);
});

test('auditFilmBoard forwards h3Files from H3-USED.md and probes shot audioDurations for dialogue_overflow', async () => {
  const { execFileSync } = await import('node:child_process');
  const { mkdir, rm, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const { resolveFfmpeg } = await import('../electron/audit-sheet.mjs');
  const { auditFilmBoard } = await import('../electron/agent-film.mjs');

  const dir = await mkdtemp(path.join(tmpdir(), 'audit-film-board-'));
  try {
    const ffmpeg = await resolveFfmpeg();
    await mkdir(path.join(dir, '01-story', 'shots'), { recursive: true });
    await mkdir(path.join(dir, '03-stills'), { recursive: true });
    await mkdir(path.join(dir, '05-voice'), { recursive: true });
    await mkdir(path.join(dir, '06-video'), { recursive: true });

    const stillPath = path.join(dir, '03-stills', '1.1.png');
    const clipPath = path.join(dir, '06-video', '1.1-plain-take.mp4');
    const voicePath = path.join(dir, '05-voice', '1.1-line.wav');
    execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=#2563eb:s=320x180:d=1', '-frames:v', '1', stillPath]);
    execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=#16a34a:s=320x180:d=2:r=24', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', clipPath]);
    execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-ar', '22050', '-ac', '1', voicePath]);

    await writeFile(path.join(dir, 'project.json'), JSON.stringify({ name: 'Audio & H3 Probe' }));
    await writeFile(
      path.join(dir, '01-story', 'shots', '1.1.md'),
      'SHOT: 1.1 — Corridor\nDURATION: 2s\nEMOTION: tense\nACTION: Eli walks down the hall.\n',
    );
    await writeFile(
      path.join(dir, 'flows-board.json'),
      JSON.stringify({
        shots: {
          '1.1': {
            pick: clipPath,
          },
        },
      }),
    );
    await writeFile(path.join(dir, 'H3-USED.md'), 'Generated with MiniMax H3:\n- 06-video/1.1-plain-take.mp4\n');

    const res = await auditFilmBoard(dir, { video: false, inlineImages: false }, { ffmpeg });
    assert.ok(
      res.issues.some((i) => i.checkId === 'licence_flag' && i.beatIndex === 1),
      `expected beat-level licence_flag via H3-USED.md h3Files, got ${JSON.stringify(res.issues)}`,
    );
    assert.ok(
      res.issues.some((i) => i.checkId === 'dialogue_overflow' && i.beatIndex === 1 && /voice audio/i.test(i.message)),
      `expected dialogue_overflow from probed 4s voice exceeding 2s shot, got ${JSON.stringify(res.issues)}`,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('planAuditPages uses 5 cols on tall 9:16 shape and pre-video board static_hold emits info with ok: true', () => {
  const tallPages = planAuditPages(10, { shape: 'tall' });
  assert.equal(tallPages.cols, 5);
  assert.deepEqual(tallPages.pages, [{ page: 1, startIndex: 0, endIndex: 10, count: 10, cols: 5, rows: 2 }]);

  const preVideoBoard = auditBoard({
    name: 'Tall Pre-Video',
    shape: 'tall',
    shots: [
      { id: '1.1', number: '1.1', scene: '1', title: 'Shot 1', duration: 5, start: '03-stills/1.1.png', emotion: 'calm' },
      { id: '1.2', number: '1.2', scene: '1', title: 'Shot 2', duration: 6, start: '03-stills/1.2.png', emotion: 'tense' },
    ],
  });
  assert.equal(preVideoBoard.ok, true, 'pre-video storyboard should not fail on static_hold before video rendering');
  assert.equal(preVideoBoard.counts.error, 0);
  const holds = preVideoBoard.issues.filter((i) => i.checkId === 'static_hold');
  assert.equal(holds.length, 2);
  assert.ok(holds.every((h) => h.severity === 'info'));
});
