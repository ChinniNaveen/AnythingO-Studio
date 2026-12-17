import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { buildAnimaticTimeline, animaticSegmentAt, formatTimecode } from '../src/animatic.mjs';
import {
  escapeHtml,
  buildReviewReelHtml,
  parseReviewJson,
  diffReviewAgainstFilm,
  applyReviewToFilm,
} from '../electron/review-reel.mjs';

const sampleFilm = {
  name: 'Harbour Dawn',
  shape: 'wide',
  music: { chosen: '06-music/theme.mp3' },
  cast: [{ name: 'Maya', description: 'Harbour pilot in a yellow coat.' }],
  scenes: [{ scene: '1', title: 'Dockside', setting: { time: 'Dawn', light: 'Cool mist' } }],
  shots: [
    {
      id: 'shot-1',
      number: '1.1',
      scene: '1',
      title: 'Fog over water',
      action: 'A slow boat emerges from the mist.',
      start: '03-stills/1.1.png',
      picked: '',
      duration: 4,
      lines: [],
    },
    {
      id: 'shot-2',
      number: '1.2',
      scene: '1',
      title: 'Maya calls out',
      action: 'Maya raises her lantern toward the pier.',
      start: '03-stills/1.2.png',
      picked: '04-video/1.2.mp4',
      voice: ['05-voice/1.2-line-1.wav'],
      duration: 5,
      lines: [{ speaker: 'Maya', line: 'Throw the mooring line!' }],
      mark: 'TODO',
      note: 'Existing director note.',
    },
    {
      id: 'shot-3',
      number: '1.3',
      scene: '1',
      title: 'Cut away',
      action: 'Removed shot.',
      mark: 'CUT',
      duration: 3,
      lines: [],
    },
    {
      id: 'shot-4',
      number: '1.4',
      scene: '1',
      title: 'Empty slate shot',
      action: 'Title card over black.',
      lines: [],
    },
  ],
};

test('buildAnimaticTimeline builds deterministic video/still/slate segments with Ken Burns, captions, and music ducking', () => {
  const tl = buildAnimaticTimeline(sampleFilm);
  assert.equal(tl.filmName, 'Harbour Dawn');
  assert.equal(tl.segments.length, 3, 'CUT shot skipped by default');
  assert.equal(tl.segments[0].mediaKind, 'still');
  assert.equal(tl.segments[0].fit.mode, 'custom');
  assert.ok(tl.segments[0].fit.end, 'still segment should have Ken Burns motion');
  assert.equal(tl.segments[1].mediaKind, 'video');
  assert.equal(tl.segments[1].start, 4);
  assert.equal(tl.segments[1].end, 9);
  assert.equal(tl.segments[2].mediaKind, 'slate');
  assert.equal(tl.totalSeconds, 13);
  assert.equal(tl.captions.length, 1);
  assert.match(tl.captions[0].text, /Throw the mooring line!/);
  assert.equal(tl.duckRanges.length, 1);
  assert.deepEqual(tl.duckRanges[0], { from: 4, to: 9 });

  const hit = animaticSegmentAt(tl, 6.2);
  assert.equal(hit.segment.shotId, 'shot-2');
  assert.equal(hit.index, 1);
  assert.ok(hit.activeCaption);
  assert.equal(formatTimecode(65.4), '01:05.4');
});

test('buildReviewReelHtml escapes XSS payloads, enforces strict zero-network CSP, and embeds only safe data images', () => {
  const xssFilm = {
    ...sampleFilm,
    name: 'Test </script><img src=x onerror=alert(1)>',
    shots: [
      {
        ...sampleFilm.shots[0],
        title: '<script>evil()</script>',
        action: 'She says "hello" & leaves.',
        note: '</script><svg onload=alert(1)>',
      },
    ],
  };
  const tl = buildAnimaticTimeline(xssFilm);
  const html = buildReviewReelHtml({
    film: xssFilm,
    timeline: tl,
    frames: {
      'shot-1': 'data:image/png;base64,iVBORw0KGgo=',
      'evil-shot': 'javascript:alert(1)',
    },
  });

  assert.match(html, /Content-Security-Policy/);
  assert.doesNotMatch(html, /https?:\/\//i, 'must contain zero network URLs');
  assert.doesNotMatch(html, /\b(fetch\s*\(|XMLHttpRequest|WebSocket)\b/);
  assert.doesNotMatch(html, /<script>evil\(\)<\/script>/);
  assert.doesNotMatch(html, /<img[^>]*onerror=/i);
  assert.doesNotMatch(html, /<svg[^>]*onload=/i);
  assert.equal((html.match(/<\/script>/gi) || []).length, 1, 'inline JSON must never break out of </script>');
  assert.doesNotMatch(html, /javascript:alert/);
  assert.ok(html.includes('data:image/png;base64,iVBORw0KGgo='));
  assert.ok(html.includes('.review.json'));
  const scriptBody = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1] || '';
  assert.doesNotThrow(() => new vm.Script(scriptBody), 'review reel inline script must compile cleanly');
  assert.equal(escapeHtml('<a "b" & \'c\'>'), '&lt;a &quot;b&quot; &amp; &#39;c&#39;&gt;');
});

test('parseReviewJson, diffReviewAgainstFilm, and applyReviewToFilm validate and apply client feedback safely', () => {
  const review = parseReviewJson({
    version: 1,
    filmName: 'Harbour Dawn',
    reviewer: 'Client A',
    exportedAt: '2026-11-22T12:00:00Z',
    shots: [
      { shotId: 'shot-1', shotNumber: '1.1', status: 'approve', note: 'Love the mist!' },
      { shotId: 'shot-2', shotNumber: '1.2', status: 'remake', note: 'Brighter lantern glow please.' },
      { shotId: 'unknown-99', shotNumber: '9.9', status: 'needs_change', note: 'Missing shot' },
    ],
  });
  assert.equal(review.shots.length, 3);
  assert.throws(() => parseReviewJson({ version: 99, shots: [] }), /version/i);
  assert.throws(() => parseReviewJson('not-json'), /review/i);

  const diff = diffReviewAgainstFilm(sampleFilm, review);
  assert.equal(diff.matched, 2);
  assert.equal(diff.unmatched.length, 1);

  const applied = applyReviewToFilm(sampleFilm, review, { appendNotes: true });
  assert.equal(applied.notesPatch['shot-1'].mark, 'OK');
  assert.match(applied.notesPatch['shot-1'].note, /Client A: Love the mist!/);
  assert.equal(applied.notesPatch['shot-2'].mark, 'REDO');
  assert.match(applied.notesPatch['shot-2'].note, /Existing director note\./);
  assert.match(applied.notesPatch['shot-2'].note, /Brighter lantern glow please\./);
  assert.equal(applied.remakeList.length, 1);
  assert.equal(applied.remakeList[0].shotId, 'shot-2');
});
