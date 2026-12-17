import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const OUT_DIR = path.resolve('test-results/cut-stage3-visual');
const items = (page, lane) => page.locator(`.cut-lane.${lane} .cut-item`);

async function assertNoOverflowOrClippedSidebar(page) {
  const report = await page.evaluate(() => {
    const docOverflow = document.documentElement.scrollWidth > window.innerWidth;
    const side = document.querySelector('.cut-side');
    if (!side) return { docOverflow, missingSide: true, sideOverflowX: false, clipped: [] };
    const sideRect = side.getBoundingClientRect();
    const sideOverflowX = side.scrollWidth > side.clientWidth + 1;
    const clipped = [];
    const controls = side.querySelectorAll('.cut-footage-search input, .cut-footage-search button');
    for (const el of controls) {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) {
        clipped.push({ label: el.getAttribute('aria-label') || el.textContent?.trim(), reason: 'zero-size' });
        continue;
      }
      if (r.left < sideRect.left - 1 || r.right > sideRect.right + 1) {
        clipped.push({ label: el.getAttribute('aria-label') || el.textContent?.trim(), reason: 'outside-side-x' });
      }
      if (el.tagName === 'BUTTON' && el.scrollWidth > el.clientWidth + 1) {
        clipped.push({ label: el.getAttribute('aria-label') || el.textContent?.trim(), reason: 'text-clipped' });
      }
    }
    return { docOverflow, missingSide: false, sideOverflowX, clipped };
  });
  expect(report.missingSide).toBe(false);
  expect(report.docOverflow).toBe(false);
  expect(report.sideOverflowX).toBe(false);
  expect(report.clipped).toEqual([]);
}

test.describe('Studio Cut Stage 3: Searchable Footage Bin', () => {
  test('search All/Spoken/Visual, highlighted snippets, tightened subclip Drop + Undo, Jump, 1280x720 Dark/Light & empty/clear', async ({ page }) => {
    mkdirSync(OUT_DIR, { recursive: true });
    const consoleErrors = [];
    const pageErrors = [];
    page.on('console', (msg) => {
      if (msg.type() !== 'error') return;
      const text = msg.text();
      if (/Not allowed to load local resource: file:\/\/\//i.test(text)) return;
      if (/Failed to load resource: the server responded with a status of 404/i.test(text)) return;
      consoleErrors.push(text);
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/tests/ui-fixtures/cut.html');
    await expect(items(page, 'video')).toHaveCount(3);
    await expect(page.getByRole('img', { name: /The frame at/ })).toBeVisible();

    const edits = () => page.evaluate(() => window.cutCalls.filter(([t]) => t === 'cut_edit').map(([, a]) => a.edit));
    const lastEdit = async () => (await edits()).at(-1);

    // 1. Searchable Footage Bin input + 3 filter pills (All, Spoken, Visual) in .cut-side
    const side = page.locator('.cut-side');
    const searchInput = side.getByRole('searchbox', { name: 'Search footage' });
    await expect(searchInput).toBeVisible();

    const filterGroup = side.getByRole('radiogroup', { name: 'Search filter' });
    await expect(filterGroup.getByRole('radio')).toHaveCount(3);
    const pillAll = filterGroup.getByRole('radio', { name: 'All' });
    const pillSpoken = filterGroup.getByRole('radio', { name: 'Spoken' });
    const pillVisual = filterGroup.getByRole('radio', { name: 'Visual' });
    await expect(pillAll).toHaveAttribute('aria-checked', 'true');
    await expect(pillSpoken).toHaveAttribute('aria-checked', 'false');
    await expect(pillVisual).toHaveAttribute('aria-checked', 'false');

    // 2. Search "bridge" in All mode -> Spoken (asha-narration.mp3) + Visual (arrival.mp4 Shot 1.1) hit cards
    await searchInput.fill('bridge');
    const hits = side.locator('.cut-search-list .cut-search-hit');
    const spokenBridgeHit = hits.filter({ hasText: 'asha-narration.mp3' });
    const visualBridgeHit = hits.filter({ hasText: 'arrival.mp4' });
    await expect(spokenBridgeHit).toHaveCount(1);
    await expect(visualBridgeHit).toHaveCount(1);

    await expect(spokenBridgeHit.locator('.cut-hit-badge[data-kind="dialogue"]')).toHaveText('Spoken');
    await expect(spokenBridgeHit.locator('.cut-hit-time')).toBeVisible();
    await expect(spokenBridgeHit.locator('.cut-hit-time')).toContainText(/\d+:\d{2}\.\d\s+–\s+\d+:\d{2}\.\d/);
    await expect(spokenBridgeHit.locator('.cut-search-hit-snippet mark').first()).toContainText(/bridge/i);

    await expect(visualBridgeHit.locator('.cut-hit-badge[data-kind="visual"]')).toHaveText('Visual');
    await expect(visualBridgeHit.locator('.cut-search-hit-title')).toContainText('1.1');
    await expect(visualBridgeHit.locator('.cut-search-hit-title')).toContainText('arrival.mp4');
    await expect(visualBridgeHit.locator('.cut-search-hit-snippet mark').first()).toContainText(/bridge/i);
    await expect(visualBridgeHit.getByRole('button', { name: /Jump to arrival\.mp4/i })).toBeVisible();

    await side.evaluate((el) => { el.scrollTop = 0; });
    await page.screenshot({ path: path.join(OUT_DIR, '01-footage-search-all-dark.png') });

    // 3. Spoken pill -> only Spoken hits; search "lights went out" -> tightened subclip, Drop at playhead, Undo in 1 step
    await pillSpoken.click();
    await expect(pillSpoken).toHaveAttribute('aria-checked', 'true');
    await expect(hits).toHaveCount(1);
    await expect(side.locator('.cut-hit-badge[data-kind="visual"]')).toHaveCount(0);
    await expect(side.locator('.cut-hit-badge[data-kind="note"]')).toHaveCount(0);
    await expect(side.locator('.cut-hit-badge[data-kind="dialogue"]')).toHaveCount(1);

    await searchInput.fill('lights went out');
    const lightsHit = hits.filter({ hasText: 'asha-narration.mp3' });
    await expect(lightsHit).toHaveCount(1);
    await expect(lightsHit.locator('.cut-hit-time')).toHaveText('0:02.7 – 0:04.6');
    await expect(lightsHit.locator('.cut-search-hit-snippet mark').first()).toContainText(/lights|went|out/i);

    // Move playhead by clicking timeline ruler (~2.0 s at default zoom 40 px/s)
    await page.locator('.cut-ruler').click({ position: { x: 80, y: 10 } });
    await expect(page.locator('.cut-time')).not.toContainText('0:00.0 /');

    await lightsHit.getByRole('button', { name: /Drop asha-narration\.mp3 at playhead/i }).click();
    await expect.poll(async () => {
      const e = await lastEdit();
      return e?.command === 'addItem' && String(e.path || '').endsWith('asha-narration.mp3');
    }).toBe(true);
    const dropCmd = await lastEdit();
    expect(dropCmd.start).toBeGreaterThan(0);
    expect(dropCmd.in).toBeCloseTo(2.75, 2);
    expect(dropCmd.length).toBeCloseTo(1.85, 2);
    await expect(items(page, 'dialogue')).toHaveCount(1);

    // Undo reverts dropped subclip in 1 step
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(items(page, 'dialogue')).toHaveCount(0);

    // 4. Visual pill + search "lantern" -> lamp.mp4 (Shot 1.2) appears; Jump seeks to Shot 1.2 and selects it
    await pillVisual.click();
    await expect(pillVisual).toHaveAttribute('aria-checked', 'true');
    await searchInput.fill('lantern');

    const lampHit = hits.filter({ hasText: 'lamp.mp4' });
    await expect(lampHit).toHaveCount(1);
    await expect(side.locator('.cut-hit-badge[data-kind="dialogue"]')).toHaveCount(0);
    await expect(lampHit.locator('.cut-hit-badge[data-kind="visual"]')).toHaveText('Visual');
    await expect(lampHit.locator('.cut-search-hit-title')).toContainText('1.2');
    await expect(lampHit.locator('.cut-search-hit-snippet mark').first()).toContainText(/lantern/i);

    const beforeJumpSrc = await page.getByRole('img', { name: /The frame at/ }).getAttribute('src');
    await lampHit.getByRole('button', { name: /Jump to lamp\.mp4/i }).click();
    await expect(items(page, 'video').nth(1)).toHaveClass(/selected/);
    await expect(page.locator('.cut-time')).toContainText('0:05.0 /');
    await expect(page.locator('.cut-inspector')).toContainText('lamp.mp4');
    await expect.poll(() => page.getByRole('img', { name: /The frame at/ }).getAttribute('src')).not.toBe(beforeJumpSrc);

    await side.evaluate((el) => { el.scrollTop = 0; });
    await page.screenshot({ path: path.join(OUT_DIR, '02-footage-search-visual-dark.png') });

    // 5. Resize to 1280x720 -> zero horizontal overflow & zero clipped sidebar controls (Dark)
    await page.setViewportSize({ width: 1280, height: 720 });
    await side.evaluate((el) => { el.scrollTop = 0; });
    await assertNoOverflowOrClippedSidebar(page);
    await page.screenshot({ path: path.join(OUT_DIR, '03-footage-search-1280x720-dark.png') });

    // 6. Switch .app from dark to light -> zero horizontal overflow & zero clipped sidebar controls (Light)
    await page.evaluate(() => {
      const app = document.querySelector('.app');
      app.classList.remove('dark');
      app.classList.add('light');
    });
    // Wait for the 160ms button theme transition to settle so the Light screenshot reflects final settled colors.
    await expect.poll(() => page.evaluate(() => {
      const pill = document.querySelector('.cut-search-pill:not(.active)');
      const btn = document.querySelector('.cut-hit-btn:not(.primary)');
      const redOf = (el) => Number(getComputedStyle(el).backgroundColor.match(/\d+/)?.[0] || 0);
      return pill && btn ? Math.min(redOf(pill), redOf(btn)) : 0;
    })).toBeGreaterThanOrEqual(200);
    await assertNoOverflowOrClippedSidebar(page);
    await page.screenshot({ path: path.join(OUT_DIR, '04-footage-search-1280x720-light.png') });

    // 7. Search unmatched term -> "No matching clips found.", then Clear footage search -> clears cleanly
    await searchInput.fill('zxq-unmatched-footage-999');
    await expect(side.locator('.cut-search-meta')).toHaveText('No matching clips found.');
    await expect(hits).toHaveCount(0);

    const clearBtn = side.getByRole('button', { name: 'Clear footage search' });
    await expect(clearBtn).toBeVisible();
    await clearBtn.click();
    await expect(searchInput).toHaveValue('');
    await expect(side.locator('.cut-search-results')).toHaveCount(0);
    await expect(clearBtn).toHaveCount(0);

    // 8. Zero console errors & zero page errors
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
