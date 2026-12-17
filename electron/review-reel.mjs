// Offline Client Review Reel HTML exporter and `.review.json` importer (Track 4A).
// Produces a strict zero-network, XSS-hardened single-file HTML review package and safely maps
// returned client review notes back onto film shot marks (`OK` / `TODO` / `REDO`) and remake queues.
// Self-contained (no unlisted `../src/` imports) so packaged Electron builds always load it cleanly.

export const REVIEW_SCHEMA_VERSION = 1;
export const REVIEW_STATUSES = Object.freeze(['approve', 'needs_change', 'remake']);
export const REVIEW_MARKS = Object.freeze({
  approve: 'OK',
  needs_change: 'TODO',
  remake: 'REDO',
});

const SAFE_DATA_IMAGE_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

function formatTimecode(seconds) {
  const safe = Math.max(0, Number.isFinite(Number(seconds)) ? Number(seconds) : 0);
  const tenthsTotal = Math.round(safe * 10);
  const wholeSeconds = Math.floor(tenthsTotal / 10);
  const tenths = tenthsTotal % 10;
  const mins = Math.floor(wholeSeconds / 60);
  const secs = wholeSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

function fallbackTimelineFromFilm(film = {}) {
  const sceneTitles = new Map();
  for (const s of Array.isArray(film.scenes) ? film.scenes : []) {
    const key = clean(s?.scene ?? s?.id);
    if (key) sceneTitles.set(key, clean(s?.title || `Scene ${key}`));
  }
  const segments = [];
  let cursor = 0;
  for (let i = 0; i < (Array.isArray(film.shots) ? film.shots.length : 0); i += 1) {
    const shot = film.shots[i];
    if (!shot || typeof shot !== 'object') continue;
    const mark = clean(shot.mark).toUpperCase();
    if (mark === 'CUT') continue;
    const dur = Number.isFinite(Number(shot.duration)) && Number(shot.duration) > 0
      ? round3(Math.max(1, Math.min(30, Number(shot.duration))))
      : 4;
    const start = round3(cursor);
    const end = round3(start + dur);
    const shotScene = clean(shot.scene);
    const picked = clean(shot.picked);
    const stillPath = clean(shot.start || shot.still || shot.frame);
    const lines = (Array.isArray(shot.lines) ? shot.lines : [])
      .map((entry) => (typeof entry === 'string'
        ? { speaker: '', line: clean(entry) }
        : { speaker: clean(entry?.speaker), line: clean(entry?.line ?? entry?.text) }))
      .filter((entry) => entry.line);
    segments.push({
      shotId: clean(shot.id || shot.number || `shot-${i + 1}`),
      shotNumber: clean(shot.number || String(segments.length + 1)),
      scene: shotScene,
      sceneTitle: sceneTitles.get(shotScene) || (shotScene ? `Scene ${shotScene}` : ''),
      title: clean(shot.title),
      action: clean(shot.action),
      mark,
      note: clean(shot.note),
      start,
      end,
      duration: dur,
      mediaKind: picked ? 'video' : (stillPath ? 'still' : 'slate'),
      lines,
    });
    cursor = end;
  }
  return {
    filmName: clean(film.name) || 'Untitled Film',
    shape: film.shape === 'tall' || film.shape === 'vertical' ? 'tall' : 'wide',
    totalSeconds: round3(cursor),
    segments,
  };
}

/** Escape HTML special characters for safe text and attribute interpolation. */
export function escapeHtml(text) {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** Serialize JSON safely for embedding inside an HTML `<script>` tag. */
export function safeInlineJson(data) {
  return JSON.stringify(data)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

function sanitizeImageDataUrl(value) {
  const text = String(value ?? '').trim();
  return SAFE_DATA_IMAGE_RE.test(text) ? text : '';
}

function safeDownloadStem(name) {
  const slug = String(name || 'film')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug || 'film';
}

/**
 * Build a standalone, zero-network HTML client review reel.
 * Reviewers open it locally in any browser, approve or request changes per shot, and download `<film>.review.json`.
 */
export function buildReviewReelHtml({
  film = {},
  timeline = null,
  frames = {},
  reviewerHint = '',
  title = '',
} = {}) {
  const tl = timeline || fallbackTimelineFromFilm(film);
  const filmTitle = clean(title || tl.filmName || film.name || 'Untitled Film');
  const frameMap = frames && typeof frames === 'object' ? frames : {};

  const reviewShots = tl.segments.map((seg) => ({
    shotId: seg.shotId,
    shotNumber: seg.shotNumber,
    scene: seg.scene,
    sceneTitle: seg.sceneTitle,
    title: seg.title,
    action: seg.action,
    timecode: formatTimecode(seg.start),
    endTimecode: formatTimecode(seg.end),
    duration: seg.duration,
    mediaKind: seg.mediaKind,
    existingMark: seg.mark,
    existingNote: seg.note,
    lines: seg.lines,
    frame: sanitizeImageDataUrl(frameMap[seg.shotId] || frameMap[seg.shotNumber] || ''),
  }));

  const payload = {
    version: REVIEW_SCHEMA_VERSION,
    filmName: filmTitle,
    shape: tl.shape,
    totalSeconds: tl.totalSeconds,
    totalTimecode: formatTimecode(tl.totalSeconds),
    reviewerHint: clean(reviewerHint),
    downloadName: `${safeDownloadStem(filmTitle)}.review.json`,
    shots: reviewShots,
  };

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; media-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline';">
<title>${escapeHtml(filmTitle)} — Review Reel</title>
<style>
  :root {
    --bg: #0c0e13;
    --panel: #151923;
    --border: #262d3d;
    --text: #eef1f7;
    --muted: #98a2b3;
    --ok: #22c55e;
    --warn: #f59e0b;
    --redo: #ef4444;
    --accent: #e6b84c;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: var(--bg);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
    line-height: 1.45;
  }
  header {
    position: sticky;
    top: 0;
    z-index: 10;
    background: rgba(12, 14, 19, 0.96);
    border-bottom: 1px solid var(--border);
    padding: 14px 20px;
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    align-items: center;
    justify-content: space-between;
  }
  .title-wrap h1 { margin: 0; font-size: 18px; }
  .meta { color: var(--muted); font-size: 13px; margin-top: 2px; }
  .toolbar { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
  input[type="text"], textarea {
    background: #0f131b;
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 8px 10px;
    font: inherit;
  }
  button {
    border: 1px solid var(--border);
    background: #1d2332;
    color: var(--text);
    border-radius: 6px;
    padding: 8px 12px;
    cursor: pointer;
    font: inherit;
    font-weight: 600;
  }
  button.primary { background: var(--accent); color: #111318; border-color: var(--accent); }
  button.active-approve { background: rgba(34, 197, 94, 0.22); border-color: var(--ok); color: #bbf7d0; }
  button.active-needs_change { background: rgba(245, 158, 11, 0.22); border-color: var(--warn); color: #fde68a; }
  button.active-remake { background: rgba(239, 68, 68, 0.22); border-color: var(--redo); color: #fecaca; }
  main { max-width: 1120px; margin: 0 auto; padding: 20px; display: grid; gap: 16px; }
  .shot-card {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 16px;
    display: grid;
    grid-template-columns: minmax(220px, 340px) 1fr;
    gap: 16px;
  }
  @media (max-width: 720px) { .shot-card { grid-template-columns: 1fr; } }
  .frame-box {
    background: #090b0f;
    border: 1px solid var(--border);
    border-radius: 8px;
    aspect-ratio: 16 / 9;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    color: var(--muted);
    font-size: 13px;
  }
  .frame-box img { width: 100%; height: 100%; object-fit: contain; display: block; }
  .shot-head { display: flex; justify-content: space-between; gap: 8px; align-items: baseline; }
  .shot-num { color: var(--accent); font-weight: 700; font-size: 13px; }
  .shot-title { font-weight: 700; font-size: 16px; margin: 4px 0; }
  .shot-action { color: var(--muted); font-size: 14px; margin: 0 0 10px; }
  .shot-lines { font-size: 13px; background: #10141d; border-radius: 6px; padding: 8px 10px; margin: 0 0 10px; }
  .decisions { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }
  .shot-card textarea { width: 100%; min-height: 64px; resize: vertical; }
  .summary-pill { color: var(--muted); font-size: 13px; }
</style>
</head>
<body>
<header>
  <div class="title-wrap">
    <h1>${escapeHtml(filmTitle)}</h1>
    <div class="meta">Offline Review Reel &middot; ${reviewShots.length} shots &middot; ${escapeHtml(payload.totalTimecode)}</div>
  </div>
  <div class="toolbar">
    <input id="reviewerInput" type="text" placeholder="Your name" value="${escapeHtml(payload.reviewerHint)}" aria-label="Reviewer name">
    <span id="summaryPill" class="summary-pill">0 reviewed</span>
    <button id="exportBtn" class="primary" type="button">Download .review.json</button>
  </div>
</header>
<main id="shotList"></main>
<script>
(function () {
  var DATA = ${safeInlineJson(payload)};
  var state = {};
  var listEl = document.getElementById('shotList');
  var reviewerEl = document.getElementById('reviewerInput');
  var summaryEl = document.getElementById('summaryPill');
  var exportBtn = document.getElementById('exportBtn');

  function updateSummary() {
    var ok = 0, warn = 0, redo = 0;
    for (var i = 0; i < DATA.shots.length; i += 1) {
      var s = state[DATA.shots[i].shotId];
      if (!s || !s.status) continue;
      if (s.status === 'approve') ok += 1;
      else if (s.status === 'needs_change') warn += 1;
      else if (s.status === 'remake') redo += 1;
    }
    summaryEl.textContent = ok + ' approved, ' + warn + ' needs change, ' + redo + ' re-make';
  }

  function render() {
    listEl.textContent = '';
    for (var i = 0; i < DATA.shots.length; i += 1) {
      (function (shot) {
        if (!state[shot.shotId]) state[shot.shotId] = { status: '', note: '' };
        var card = document.createElement('section');
        card.className = 'shot-card';

        var frameBox = document.createElement('div');
        frameBox.className = 'frame-box';
        if (shot.frame) {
          var img = document.createElement('img');
          img.src = shot.frame;
          img.alt = 'Shot ' + shot.shotNumber;
          frameBox.appendChild(img);
        } else {
          frameBox.textContent = 'Shot ' + shot.shotNumber + ' (' + shot.mediaKind + ')';
        }
        card.appendChild(frameBox);

        var body = document.createElement('div');
        var head = document.createElement('div');
        head.className = 'shot-head';
        var num = document.createElement('span');
        num.className = 'shot-num';
        num.textContent = 'Shot ' + shot.shotNumber + (shot.sceneTitle ? ' · ' + shot.sceneTitle : '');
        var tc = document.createElement('span');
        tc.className = 'meta';
        tc.textContent = shot.timecode + ' - ' + shot.endTimecode + ' (' + shot.duration + 's)';
        head.appendChild(num);
        head.appendChild(tc);
        body.appendChild(head);

        var title = document.createElement('div');
        title.className = 'shot-title';
        title.textContent = shot.title || 'Untitled shot';
        body.appendChild(title);

        if (shot.action) {
          var action = document.createElement('p');
          action.className = 'shot-action';
          action.textContent = shot.action;
          body.appendChild(action);
        }

        if (shot.lines && shot.lines.length) {
          var linesBox = document.createElement('div');
          linesBox.className = 'shot-lines';
          linesBox.textContent = shot.lines.map(function (l) {
            return (l.speaker ? l.speaker + ': ' : '') + l.line;
          }).join(' / ');
          body.appendChild(linesBox);
        }

        var decisions = document.createElement('div');
        decisions.className = 'decisions';
        var options = [
          ['approve', 'Approve'],
          ['needs_change', 'Needs change'],
          ['remake', 'Re-make']
        ];
        var buttons = [];
        options.forEach(function (pair) {
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.textContent = pair[1];
          btn.addEventListener('click', function () {
            state[shot.shotId].status = state[shot.shotId].status === pair[0] ? '' : pair[0];
            buttons.forEach(function (b) {
              b.el.className = state[shot.shotId].status === b.key ? ('active-' + b.key) : '';
            });
            updateSummary();
          });
          buttons.push({ key: pair[0], el: btn });
          decisions.appendChild(btn);
        });
        body.appendChild(decisions);

        var ta = document.createElement('textarea');
        ta.placeholder = 'Notes for shot ' + shot.shotNumber + '...';
        ta.addEventListener('input', function () {
          state[shot.shotId].note = ta.value;
        });
        body.appendChild(ta);

        card.appendChild(body);
        listEl.appendChild(card);
      })(DATA.shots[i]);
    }
    updateSummary();
  }

  exportBtn.addEventListener('click', function () {
    var out = {
      version: DATA.version,
      filmName: DATA.filmName,
      reviewer: reviewerEl.value.trim(),
      exportedAt: new Date().toISOString(),
      shots: DATA.shots.map(function (shot) {
        var entry = state[shot.shotId] || { status: '', note: '' };
        return {
          shotId: shot.shotId,
          shotNumber: shot.shotNumber,
          timecode: shot.timecode,
          status: entry.status,
          note: entry.note.trim()
        };
      }).filter(function (s) { return s.status || s.note; })
    };
    var blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = DATA.downloadName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  });

  render();
})();
</script>
</body>
</html>`;
}

/** Validate and normalize a `.review.json` string or parsed object. */
export function parseReviewJson(raw) {
  let obj = raw;
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw);
    } catch {
      throw new Error('Could not parse review JSON file.');
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new Error('Invalid review file: expected a JSON object.');
  }
  if (obj.version !== REVIEW_SCHEMA_VERSION) {
    throw new Error(`Unsupported review file version: ${obj.version}. Expected version ${REVIEW_SCHEMA_VERSION}.`);
  }
  if (!Array.isArray(obj.shots)) {
    throw new Error('Invalid review file: shots list is missing.');
  }

  const shots = obj.shots.map((entry, idx) => {
    if (!entry || typeof entry !== 'object') {
      throw new Error(`Invalid review shot entry at index ${idx}.`);
    }
    const status = clean(entry.status).toLowerCase();
    if (status && !REVIEW_STATUSES.includes(status)) {
      throw new Error(`Invalid review status "${status}" at index ${idx}.`);
    }
    return {
      shotId: clean(entry.shotId),
      shotNumber: clean(entry.shotNumber),
      timecode: clean(entry.timecode),
      status,
      note: clean(entry.note),
    };
  });

  return {
    version: REVIEW_SCHEMA_VERSION,
    filmName: clean(obj.filmName),
    reviewer: clean(obj.reviewer),
    exportedAt: clean(obj.exportedAt),
    shots,
  };
}

/** Match a validated review against a film's shot list without modifying the film. */
export function diffReviewAgainstFilm(film = {}, reviewInput) {
  const review = parseReviewJson(reviewInput);
  const filmShots = Array.isArray(film.shots) ? film.shots : [];
  const byId = new Map();
  const byNumber = new Map();
  for (const shot of filmShots) {
    if (!shot || typeof shot !== 'object') continue;
    if (shot.id) byId.set(clean(shot.id), shot);
    if (shot.number) byNumber.set(clean(shot.number), shot);
  }

  const entries = [];
  const unmatched = [];

  for (const item of review.shots) {
    const shot = (item.shotId && byId.get(item.shotId)) || (item.shotNumber && byNumber.get(item.shotNumber)) || null;
    if (!shot) {
      unmatched.push(item);
      continue;
    }
    const nextMark = item.status ? REVIEW_MARKS[item.status] : clean(shot.mark);
    entries.push({
      shotId: clean(shot.id || shot.number),
      shotNumber: clean(shot.number),
      shot,
      reviewEntry: item,
      currentMark: clean(shot.mark),
      nextMark,
      noteChanged: Boolean(item.note),
    });
  }

  return {
    matched: entries.length,
    unmatched,
    entries,
    reviewer: review.reviewer,
  };
}

/**
 * Convert matched client review decisions into a ready-to-save shot notes/marks patch and remake queue.
 */
export function applyReviewToFilm(film = {}, reviewInput, { appendNotes = true, onlySelectedIds = null } = {}) {
  const diff = diffReviewAgainstFilm(film, reviewInput);
  const allowed = onlySelectedIds
    ? new Set(Array.from(onlySelectedIds, (id) => clean(id)))
    : null;

  const notesPatch = {};
  const remakeList = [];
  let appliedCount = 0;

  for (const entry of diff.entries) {
    if (allowed && !allowed.has(entry.shotId)) continue;
    const { reviewEntry, shot } = entry;
    if (!reviewEntry.status && !reviewEntry.note) continue;

    const mark = reviewEntry.status ? REVIEW_MARKS[reviewEntry.status] : clean(shot.mark);
    const existingNote = clean(shot.note);
    const attributedNote = reviewEntry.note
      ? (diff.reviewer ? `${diff.reviewer}: ${reviewEntry.note}` : reviewEntry.note)
      : '';

    let finalNote = existingNote;
    if (attributedNote) {
      if (appendNotes && existingNote) {
        finalNote = existingNote.includes(attributedNote)
          ? existingNote
          : `${existingNote}\n${attributedNote}`;
      } else {
        finalNote = attributedNote;
      }
    }

    notesPatch[entry.shotId] = { mark, note: finalNote };
    appliedCount += 1;

    if (reviewEntry.status === 'remake' || mark === 'REDO') {
      remakeList.push({
        shotId: entry.shotId,
        shotNumber: entry.shotNumber,
        title: clean(shot.title),
        reason: attributedNote || 'Marked for re-make in client review.',
      });
    }
  }

  return {
    notesPatch,
    remakeList,
    appliedCount,
    unmatched: diff.unmatched,
  };
}
