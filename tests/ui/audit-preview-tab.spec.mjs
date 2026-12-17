import { expect, test } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

test.use({ channel: 'chrome' });

const REAL_JSON = process.env.AUDIT_REAL_JSON || '';
const SHOT_DIR = process.env.AUDIT_SHOT_DIR ? path.resolve(process.env.AUDIT_SHOT_DIR) : '';

function svgContactSheet(pageNum, totalPages, beatCount) {
  const cards = [];
  for (let i = 0; i < Math.min(12, beatCount); i += 1) {
    const col = i % 4;
    const row = Math.floor(i / 4);
    const x = 18 + col * 314;
    const y = 76 + row * 212;
    const border = i % 5 === 0 ? '#ef4444' : '#f59e0b';
    cards.push(
      `<rect x="${x}" y="${y}" width="302" height="198" rx="6" fill="#131824" stroke="${border}" stroke-width="3"/>`
      + `<rect x="${x + 8}" y="${y + 34}" width="286" height="132" fill="#1e293b"/>`
      + `<text x="${x + 12}" y="${y + 22}" fill="#fde68a" font-family="sans-serif" font-size="13" font-weight="700">#${String((pageNum - 1) * 16 + i + 1).padStart(2, '0')} Beat ${i + 1}</text>`
      + `<text x="${x + 12}" y="${y + 186}" fill="#cbd5e1" font-family="sans-serif" font-size="11">Preview contact sheet tile</text>`,
    );
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="728" viewBox="0 0 1280 728">`
    + `<rect width="1280" height="728" fill="#0d111a"/>`
    + `<rect width="1280" height="58" fill="#151b28"/>`
    + `<text x="20" y="37" fill="#f8fafc" font-family="sans-serif" font-size="22" font-weight="700">Audit Contact Sheet — Page ${pageNum}/${totalPages}</text>`
    + cards.join('')
    + `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function buildSyntheticAudit() {
  const beats = Array.from({ length: 28 }, (_, i) => {
    const idx = i + 1;
    const scene = String(Math.floor(i / 5) + 1);
    const shotId = `${scene}.${(i % 5) + 1}`;
    const start = Math.round(i * 9.8 * 100) / 100;
    const duration = 9.8;
    const isErr = idx % 4 === 0;
    return {
      index: idx,
      id: shotId,
      shotId,
      label: `${shotId} Beat ${idx} — Night corridor dialogue check`,
      scene,
      start,
      end: Math.round((start + duration) * 100) / 100,
      duration,
      path: `D:/Films/Demo/06-video/shot-${shotId}.mp4`,
      framePath: `D:/Films/Demo/03-stills/shot-${shotId}.png`,
      frames: [`D:/Films/Demo/03-stills/shot-${shotId}.png`],
      audioFiles: [],
      fileName: `shot-${shotId}.mp4`,
      isStill: isErr,
      emotion: '',
      line: `Spoken line for beat ${idx} testing multi-line wrapping cleanly.`,
      status: isErr ? 'error' : 'warn',
      badges: isErr ? ['HOLD', 'FLAT', 'H3'] : ['FLAT', 'H3'],
      issueIds: [],
    };
  });

  const issues = [];
  for (let i = 0; i < 9; i += 1) {
    const b = beats[i * 3 % beats.length];
    issues.push({
      id: `static_hold-${i + 1}`,
      checkId: 'static_hold',
      severity: 'error',
      beatIndex: i === 8 ? null : b.index,
      ...(i === 8 ? {} : { shotId: b.shotId, start: b.start }),
      badge: 'HOLD',
      message: i === 8
        ? 'Static still images account for 70.93s / 274.6s (26%, max 15%).'
        : `Beat #${b.index} (${b.label}) holds a still image for ${b.duration}s (limit 4s).`,
    });
  }
  for (let i = 0; i < 30; i += 1) {
    const b = beats[i % beats.length];
    issues.push({
      id: `licence_flag-${i + 10}`,
      checkId: 'licence_flag',
      severity: 'warn',
      beatIndex: b.index,
      shotId: b.shotId,
      start: b.start,
      badge: 'H3',
      message: `Beat #${b.index} (${b.label}) uses MiniMax H3 (non-EU/UK/US/KR commercial licence; must credit "MiniMax H3").`,
    });
  }

  return {
    ok: false,
    mode: 'board',
    title: 'The Voicemail From Tomorrow - draft 3',
    shape: 'wide',
    resolution: '1920x1080',
    totalBeats: beats.length,
    uniqueMedia: beats.length,
    repeatCount: 0,
    staticHoldCount: 8,
    staticSeconds: 70.93,
    totalSeconds: 274.6,
    counts: { error: 9, warn: 30, info: 0 },
    statusPill: '28/28 / 8 HOLDS',
    issues,
    beats,
    sheets: [
      { page: 1, file: svgContactSheet(1, 2, 16), width: 1920, height: 1628, bytes: 608059, startIndex: 0, endIndex: 16, count: 16 },
      { page: 2, file: svgContactSheet(2, 2, 12), width: 1920, height: 1138, bytes: 429526, startIndex: 16, endIndex: 28, count: 12 },
    ],
    video: {
      file: '',
      width: 1280,
      height: 720,
      fps: 24,
      duration: 274.6,
      bytes: 8447973,
      hasAudio: true,
      audioTrackCount: 2,
      segmentCount: 28,
    },
    generatedAt: '2026-11-27T06:35:02.732Z',
  };
}

function loadAuditFixture() {
  const localMediaFiles = new Map();
  if (REAL_JSON && existsSync(REAL_JSON)) {
    const raw = JSON.parse(readFileSync(REAL_JSON, 'utf8'));
    const mapAsset = (absPath) => {
      if (!absPath || !existsSync(absPath)) return '';
      const name = path.basename(absPath);
      localMediaFiles.set(name, absPath);
      return `http://127.0.0.1:5178/__audit-media/${encodeURIComponent(name)}`;
    };
    const sheets = (raw.sheets || []).map((s) => ({ ...s, file: mapAsset(s.file) || s.file }));
    const video = raw.video ? { ...raw.video, file: mapAsset(raw.video.file) || raw.video.file } : null;
    return { audit: { ...raw, sheets, ...(video ? { video } : {}) }, localMediaFiles, isReal: true };
  }
  const audit = buildSyntheticAudit();
  // Serve a tiny valid MP4 placeholder route in synthetic mode so Video Audit renders the full player + Beat Timeline Strip.
  audit.video.file = 'http://127.0.0.1:5178/__audit-media/synthetic-preview.mp4';
  return { audit, localMediaFiles, isReal: false };
}

function buildBoardFromAudit(audit) {
  const sceneMap = new Map();
  const shots = (audit.beats || []).map((b, idx) => {
    const sc = String(b.scene || '1');
    if (!sceneMap.has(sc)) {
      sceneMap.set(sc, { scene: sc, title: `Scene ${sc}`, total: 0, seconds: 0, pictures: [] });
    }
    const scEntry = sceneMap.get(sc);
    scEntry.total += 1;
    scEntry.seconds += Number(b.duration) || 5;
    return {
      id: String(b.shotId || b.id || `1.${idx + 1}`),
      number: String(b.shotId || b.id || `1.${idx + 1}`),
      scene: sc,
      title: String(b.label || `Shot ${idx + 1}`).replace(/^\S+\s+/, ''),
      duration: Number(b.duration) || 5,
      stage: b.isStill ? 'still' : 'video',
      mark: '',
      note: '',
      start: '',
      between: [],
      end: null,
      otherStills: [],
      takes: [],
      picked: null,
      audio: [],
      characters: 'Eli',
      speakers: b.line ? ['Eli'] : [],
      lines: b.line ? [{ speaker: 'Eli', line: b.line }] : [],
      action: b.label || '',
      steps: { image: true, voice: false, clip: !b.isStill, talk: false, approved: false },
    };
  });

  return {
    name: audit.title || 'Audit Demo Film',
    root: 'D:/Films/VoicemailAuditTest',
    shape: audit.shape || 'wide',
    description: 'Audit & Preview regression fixture film.',
    look: { style: '35mm nocturnal drama' },
    problems: [],
    approvals: {},
    cast: [{ key: 'eli', name: 'Eli', kind: 'person', scenes: [...sceneMap.keys()] }],
    sets: [],
    scenes: [...sceneMap.values()],
    shots,
  };
}

async function assertIssueRowsLayout(page, selector, label) {
  const report = await page.evaluate((sel) => {
    const list = document.querySelector('.audit-issues-list');
    const items = [...document.querySelectorAll(sel)];
    const overlaps = [];
    const clipped = [];
    const crushed = [];
    const rects = items.map((el) => {
      const r = el.getBoundingClientRect();
      return {
        top: r.top,
        bottom: r.bottom,
        height: r.height,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        text: (el.innerText || '').replace(/\s+/g, ' ').slice(0, 60),
      };
    });
    for (let i = 0; i < rects.length; i += 1) {
      const cur = rects[i];
      if (cur.height < 42) crushed.push(`#${i} h=${Math.round(cur.height)} "${cur.text}"`);
      if (cur.scrollHeight > cur.clientHeight + 2) {
        clipped.push(`#${i} scrollH=${cur.scrollHeight} clientH=${cur.clientHeight} "${cur.text}"`);
      }
      if (i + 1 < rects.length) {
        const next = rects[i + 1];
        if (cur.bottom > next.top + 1) {
          overlaps.push(`#${i}(bottom=${cur.bottom.toFixed(1)}) > #${i + 1}(top=${next.top.toFixed(1)})`);
        }
      }
    }
    return {
      count: items.length,
      listScrollHeight: list ? list.scrollHeight : 0,
      listClientHeight: list ? list.clientHeight : 0,
      overlaps,
      clipped,
      crushed,
      minHeight: rects.length ? Math.min(...rects.map((r) => r.height)) : 0,
      maxHeight: rects.length ? Math.max(...rects.map((r) => r.height)) : 0,
    };
  }, selector);

  expect(report.count, `${label}: expected all 39 issue rows`).toBe(39);
  expect(report.overlaps, `${label}: no two rows may overlap vertically`).toEqual([]);
  expect(report.clipped, `${label}: zero clipped/crushed text (scrollHeight <= clientHeight + 2)`).toEqual([]);
  expect(report.crushed, `${label}: no row crushed below natural height`).toEqual([]);
  expect(report.listScrollHeight, `${label}: issues list should scroll cleanly`).toBeGreaterThan(report.listClientHeight);
  return report;
}

test('Films Audit & Preview inline tab sits right of Storyboard and renders 39 issues without overlap in Dark & Light modes', async ({ page }) => {
  const { audit, localMediaFiles, isReal } = loadAuditFixture();
  const boardState = buildBoardFromAudit(audit);
  if (SHOT_DIR) mkdirSync(SHOT_DIR, { recursive: true });

  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      // Ignore synthetic empty MP4 decode note only in synthetic CI mode.
      if (!isReal && /MEDIA_ELEMENT_ERROR|Failed to load resource/i.test(txt)) return;
      errors.push(`console.error: ${txt}`);
    }
  });

  await page.route('**/__audit-media/**', async (route) => {
    const url = new URL(route.request().url());
    const fileName = decodeURIComponent(path.basename(url.pathname));
    const absPath = localMediaFiles.get(fileName);
    if (!absPath || !existsSync(absPath)) {
      await route.fulfill({ status: 200, contentType: 'video/mp4', body: Buffer.alloc(0) });
      return;
    }
    const ext = path.extname(absPath).toLowerCase();
    const contentType = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg'
      : ext === '.png' ? 'image/png'
        : ext === '.mp4' ? 'video/mp4'
          : 'application/octet-stream';
    const total = statSync(absPath).size;
    const range = route.request().headers().range;
    const buf = readFileSync(absPath);
    if (range && /^bytes=\d*-\d*$/i.test(range)) {
      const [startStr, endStr] = range.replace(/^bytes=/i, '').split('-');
      const start = startStr ? Number(startStr) : 0;
      const end = endStr ? Math.min(total - 1, Number(endStr)) : total - 1;
      await route.fulfill({
        status: 206,
        headers: {
          'Content-Type': contentType,
          'Content-Range': `bytes ${start}-${end}/${total}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': String(end - start + 1),
        },
        body: buf.subarray(start, end + 1),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Accept-Ranges': 'bytes',
        'Content-Length': String(total),
      },
      body: buf,
    });
  });

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.addInitScript(({ board, auditRes }) => {
    localStorage.setItem('flows-setup', JSON.stringify({ choice: 'pc', at: '2026-11-27' }));
    localStorage.setItem('flows-welcome-seen', '1');
    localStorage.setItem('flows-film-folder', board.root);
    localStorage.setItem('flows-theme', 'dark');

    window.__auditCalls = [];
    window.desktop = {
      platform: 'win32',
      filmBoardChoose: async () => board.root,
      filmBoardRead: async () => structuredClone(board),
      filmBoardSave: async () => ({ ok: true }),
      filmBoardUndoState: async () => ({ undo: 0, redo: 0 }),
      filmBoardUpdateDetails: async (change) => {
        if (change?.approval?.stop) {
          board.approvals = { ...(board.approvals || {}), [change.approval.stop]: Boolean(change.approval.on) };
        }
        return structuredClone(board);
      },
      filmAudit: async (opts) => {
        window.__auditCalls.push(opts || {});
        return structuredClone(auditRes);
      },
      filmBoardOpen: async () => '',
      showFolder: async () => true,
      pluginStatus: async () => ({ providers: [] }),
      narrators: async () => ({ narrators: [] }),
      brainRead: async () => ({ studio: { version: 1, facts: [], rules: [], verdicts: [], decisions: [] }, film: null }),
      studioFoldersGet: async () => ({ folders: [] }),
    };
  }, { board: boardState, auditRes: audit });

  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Films', exact: true }).click();

  // 1. Verify exact Films tab order and that "Audit & Preview" sits immediately right of "Storyboard"
  const filmTabs = page.locator('.movie-page .movie-tabs [role="tab"]');
  await expect(filmTabs).toHaveCount(7);
  const tabLabels = (await filmTabs.allInnerTexts()).map((t) => t.trim());
  expect(tabLabels).toEqual([
    'Story',
    'Characters',
    'Locations',
    'Storyboard',
    'Audit & Preview',
    'Progress',
    'Continuity',
  ]);

  const boardBox = await page.locator('.movie-page .movie-tabs').getByRole('tab', { name: 'Storyboard', exact: true }).boundingBox();
  const auditBox = await page.locator('.movie-page .movie-tabs').getByRole('tab', { name: 'Audit & Preview', exact: true }).boundingBox();
  const progressBox = await page.locator('.movie-page .movie-tabs').getByRole('tab', { name: 'Progress', exact: true }).boundingBox();
  expect(auditBox.x).toBeGreaterThanOrEqual(boardBox.x + boardBox.width - 2);
  expect(auditBox.x + auditBox.width).toBeLessThanOrEqual(progressBox.x + 2);
  expect(Math.abs(auditBox.y - boardBox.y)).toBeLessThanOrEqual(4);

  // Open the film via "Open a film" button (followProject starts with no project film linked)
  const openFilmBtn = page.getByRole('button', { name: 'Open a film' });
  if (await openFilmBtn.isVisible().catch(() => false)) {
    await openFilmBtn.click();
  }
  await expect(page.locator('.shot-tile').first()).toBeVisible();
  // Storyboard must NOT have a redundant "Audit & Preview" button now that the inline tab sits right beside it.
  await expect(page.locator('.board-bar').getByRole('button', { name: /Audit & Preview/i })).toHaveCount(0);

  // 2. Open inline Films -> Audit & Preview tab (Dark mode, 1280x720)
  await page.locator('.movie-page .movie-tabs').getByRole('tab', { name: 'Audit & Preview', exact: true }).click();
  const inlinePanel = page.locator('section.audit-inline-panel.audit-view');
  await expect(inlinePanel).toBeVisible();
  await expect(page.locator('.movie-page .board-bar')).toHaveCount(0);
  await expect(page.locator('dialog.audit-modal[open]')).toHaveCount(0);
  await expect(inlinePanel.locator('.audit-close-btn')).toHaveCount(0);

  // Contact Sheets mode: check Page 1 then switch to Page 2 (matching Naveen's screenshot)
  const sheetImg = inlinePanel.locator('.audit-sheet-viewport img');
  await expect(sheetImg).toBeVisible();
  await expect.poll(async () => sheetImg.evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);

  await assertIssueRowsLayout(page, '.audit-issue-row', 'Dark Contact Sheets (top)');

  // Switch to Page 2 and scroll issues list into the H3 warnings range (beats #9..#28 from original bug report)
  await inlinePanel.locator('.audit-page-tabs').getByRole('tab', { name: 'Page 2' }).click();
  await expect.poll(async () => sheetImg.evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
  await inlinePanel.locator('.audit-issues-list').evaluate((el) => { el.scrollTop = 900; });
  await page.waitForTimeout(150);
  await assertIssueRowsLayout(page, '.audit-issue-row', 'Dark Contact Sheets (Page 2 scrolled)');

  const darkOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(darkOverflow).toBeLessThanOrEqual(2);
  if (SHOT_DIR) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'audit-tab-sheets-dark-1280.png') });
  }

  // 3. Video Audit mode (Dark mode, 1280x720)
  await inlinePanel.locator('.audit-view-switch').getByRole('tab', { name: /Video Audit/i }).click();
  const videoStage = inlinePanel.locator('.audit-video-stage');
  await expect(videoStage).toBeVisible();
  const videoStageBox = await videoStage.boundingBox();
  expect(videoStageBox.height).toBeGreaterThanOrEqual(150);

  if (isReal) {
    await expect.poll(async () => inlinePanel.locator('.audit-video-stage video').evaluate((v) => v.readyState)).toBeGreaterThanOrEqual(1);
  }

  const beatStrip = inlinePanel.locator('.audit-beat-strip');
  await expect(beatStrip).toBeVisible();
  const beatStripBox = await beatStrip.boundingBox();
  expect(beatStripBox.height).toBeGreaterThanOrEqual(44);
  const beatPillOverlaps = await beatStrip.evaluate((strip) => {
    const pills = [...strip.querySelectorAll('.audit-beat-pill')];
    const bad = [];
    for (let i = 0; i + 1 < pills.length; i += 1) {
      const a = pills[i].getBoundingClientRect();
      const b = pills[i + 1].getBoundingClientRect();
      if (a.right > b.left + 1) bad.push(`pill #${i} overlaps #${i + 1}`);
    }
    return bad;
  });
  expect(beatPillOverlaps).toEqual([]);

  // Click Beat #3 pill to verify seek interaction & active highlight
  await beatStrip.locator('[data-beat-index="3"]').click();
  if (isReal) {
    await expect.poll(async () => inlinePanel.locator('.audit-video-stage video').evaluate((v) => !v.seeking && v.readyState >= 2 && v.currentTime >= 8.5)).toBe(true);
  }
  await expect(beatStrip.locator('[data-beat-index="3"]')).toHaveClass(/active/);

  await assertIssueRowsLayout(page, '.audit-issue-card', 'Dark Video Audit');
  // Film-level summary issue (no beatIndex/shotId) must render static with no Jump button
  const staticVideoCard = inlinePanel.locator('.audit-issue-card.static');
  await expect(staticVideoCard).toHaveCount(1);
  await expect(staticVideoCard.locator('.audit-issue-actions')).toHaveCount(0);
  if (SHOT_DIR) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'audit-tab-video-dark-1280.png') });
  }

  // 4. Switch to Light mode at 1280x720 and verify Contact Sheets + Video Audit + header button contrast
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);

  // Header action buttons must NOT inherit dark-slate header background (#1e293b = rgb(30, 41, 59))
  const rerunBg = await inlinePanel.locator('.audit-modal-actions button.audit-head-btn').first().evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(rerunBg).not.toBe('rgb(30, 41, 59)');

  await assertIssueRowsLayout(page, '.audit-issue-card', 'Light Video Audit');
  const lightVideoOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(lightVideoOverflow).toBeLessThanOrEqual(2);
  if (SHOT_DIR) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'audit-tab-video-light-1280.png') });
  }

  await inlinePanel.locator('.audit-view-switch').getByRole('tab', { name: /Contact Sheets/i }).click();
  await expect(sheetImg).toBeVisible();
  await inlinePanel.locator('.audit-issues-list').evaluate((el) => { el.scrollTop = 0; });
  await page.waitForTimeout(150);
  await assertIssueRowsLayout(page, '.audit-issue-row', 'Light Contact Sheets');
  const lightSheetsOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(lightSheetsOverflow).toBeLessThanOrEqual(2);
  if (SHOT_DIR) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'audit-tab-sheets-light-1280.png') });
  }

  // 5. Verify clicking an issue jumps back to Storyboard and opens the ShotDrawer
  await inlinePanel.locator('.audit-issue-row').first().click();
  await expect(page.locator('.movie-page .movie-tabs').getByRole('tab', { name: 'Storyboard', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.shot-drawer')).toBeVisible();

  expect(errors).toEqual([]);
});
