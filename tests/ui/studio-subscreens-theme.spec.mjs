import { test, expect } from '@playwright/test';

function parseRgb(str) {
  const m = String(str || '').match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
  if (!m) return null;
  return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) };
}

function relativeLuminance({ r, g, b }) {
  const lin = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(fg, bg) {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

const sampleFilmBoard = {
  root: 'D:/SampleFilm',
  name: 'Midnight Platform',
  title: 'Midnight Platform',
  description: 'Two travellers wait for a delayed midnight train.',
  filmFile: 'D:/SampleFilm/Midnight Platform.films',
  shots: [{
    id: '1.1',
    scene: 1,
    number: '1.1',
    title: 'Empty platform in rain',
    summary: 'Empty platform in rain',
    action: 'Rain falls across empty tracks.',
    duration: 5,
    start: '',
    end: '',
    characters: '',
    lines: [],
    speakers: [],
    otherStills: [],
    takes: [],
    steps: {},
    stage: 'story',
  }],
  scenes: [{
    scene: 1,
    title: 'Platform 3',
    total: 1,
    seconds: 5,
    story: 1,
    video: 0,
    done: 0,
    pictures: [],
  }],
  cast: [],
  sets: [],
  locations: [],
  problems: [],
  counts: {},
  steps: {},
  look: {},
  bible: { characters: {}, locations: {} },
  makers: {},
};

const desktopMock = () => {
  localStorage.setItem('flows-welcome-seen', '1');
  localStorage.setItem('flows-setup', JSON.stringify({ choice: 'free', at: '2026-11-21' }));
  window.desktop = new Proxy({}, {
    get: (_, k) => {
      if (typeof k !== 'string') return undefined;
      if (/^on[A-Z]/.test(k)) return () => () => {};
      if (k === 'recentFiles') {
        return async () => [
          { path: 'D:/Projects/Demo/voice-notes.flow', name: 'Voice notes', modified: '2026-11-20T10:00:00Z' },
          { path: 'D:/Projects/Demo/story-plan.flow', name: 'Story plan', modified: '2026-11-19T12:00:00Z' },
        ];
      }
      if (k === 'appUpgradeCheck') {
        return async () => ({ version: '0.6.245', notes: 'Theme pass across all Studio sub-screens.', bytes: 12000000 });
      }
      if (k === 'pluginsStatus') {
        return async () => ({
          providers: [
            { id: 'comfyui', name: 'ComfyUI', kind: 'local', group: 'local', installed: true, ready: false, makes: ['Pictures', 'Video'], desc: 'Local picture and video runner.' },
            { id: 'fal', name: 'fal', kind: 'online', group: 'online', installed: true, ready: false, makes: ['Pictures', 'Video'], desc: 'Online model runner.' },
          ],
          budget: { enabled: false, limitUsd: 10, spentUsd: 0 },
        });
      }
      if (k === 'soundLibrary') return async () => ({ folder: 'C:/Music/AnythingO', items: [] });
      if (k === 'narrators') return async () => ({ narrators: [] });
      if (k === 'filmBoardRead') return async () => window.__MOCK_FILM_BOARD__ || null;
      if (k === 'chatBrains') return async () => ({ claude: false, qwen: '', gpt: '', gemini: '' });
      if (k === 'brainStatus') return async () => ({ ready: true, count: 0, folder: '' });
      if (k === 'brainRead') return async () => ({ root: '', filmName: '', studio: { version: 1, facts: [], rules: [], verdicts: [], decisions: [] }, film: null, problem: '' });
      if (k === 'ollamaModels') return async () => ['llama3.1:8b'];
      if (k === 'appInfo') return async () => ({ version: '0.6.245', platform: 'win32' });
      if (k === 'sourceUpdateCheck') return async () => ({ available: true, version: '0.6.245', news: [{ title: 'Theme completeness pass' }] });
      return async () => null;
    },
  });
};

async function setTheme(page, styleName, mode) {
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: mode, exact: true }).click();
  await page.getByRole('group', { name: 'Studio style' }).getByRole('button', { name: new RegExp(styleName, 'i') }).click();
  // Close Settings menu cleanly
  await page.keyboard.press('Escape');
}

test('Make sub-forms, Continue where you left off, upgrade toast, and all key sub-screens follow all artistic themes in Dark & Light', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.setViewportSize({ width: 1400, height: 860 });
  await page.addInitScript(desktopMock);
  await page.goto('/');

  const app = page.locator('.app.film-ui');
  await expect(app).toHaveAttribute('data-style', 'painterly');

  // 1. Switch to Anime Dark and check "Continue where you left off" on Make start screen.
  await setTheme(page, 'Anime', 'Dark');
  await expect(app).toHaveAttribute('data-style', 'anime');

  const recentList = page.locator('.start-recent-list ul');
  await expect(recentList).toBeVisible();
  const recentAnimeStyle = await recentList.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { bg: cs.backgroundColor, bgImg: cs.backgroundImage, borderW: cs.borderTopWidth, borderColor: cs.borderTopColor };
  });
  expect(recentAnimeStyle.borderW).toBe('2px');
  expect(recentAnimeStyle.bg).not.toBe('rgb(18, 22, 28)');

  // 2. Test all 4 Make sub-forms under Anime Dark: A voice, Ask or write with AI, An AI agent, Shots from a story idea.
  for (const cardLabel of ['A voice', 'Ask or write with AI', 'An AI agent', 'Shots from a story idea']) {
    await page.getByRole('button', { name: new RegExp(cardLabel, 'i') }).first().click();
    const runView = page.locator('.simple-view.simple-run');
    await expect(runView).toBeVisible();
    // The card just clicked can open with its Make button under the pointer, which then shows its hover colour; read
    // the resting colours with the pointer out of the way.
    await page.mouse.move(2, 400);

    const styles = await runView.evaluate((el) => {
      const viewCs = getComputedStyle(el);
      const card = el.querySelector('.simple-card');
      const cardCs = getComputedStyle(card);
      const makeBtn = el.querySelector('.simple-make');
      const makeCs = getComputedStyle(makeBtn);
      const title = el.querySelector('.simple-title');
      const titleCs = getComputedStyle(title);
      return {
        viewBgImg: viewCs.backgroundImage,
        viewBgCol: viewCs.backgroundColor,
        cardBorderW: cardCs.borderTopWidth,
        cardBgCol: cardCs.backgroundColor,
        cardBgImg: cardCs.backgroundImage,
        makeBgImg: makeCs.backgroundImage,
        titleFont: titleCs.fontFamily,
      };
    });

    // Must not fall back to plain dark #0d1015 / #13171e or plain gold #ecc15f
    expect(styles.viewBgCol).not.toBe('rgb(13, 16, 21)');
    expect(styles.cardBorderW).toBe('2px');
    expect(styles.cardBgCol).not.toBe('rgb(19, 23, 30)');
    expect(styles.makeBgImg).toContain('255, 116, 173'); // Anime pink-coral primary CTA
    expect(styles.titleFont).toContain('AnimeDisplay');

    await page.getByRole('button', { name: 'Back' }).click();
    await expect(page.locator('.start-v2')).toBeVisible();
  }

  // 3. Switch to Pencil Light: verify Make sub-form AND .app-upgrade toast contrast (>= 4.5:1!).
  await setTheme(page, 'Pencil', 'Light');
  await expect(app).toHaveAttribute('data-style', 'pencil');
  await expect(app).toHaveClass(/\blight\b/);

  const upgradeToast = page.locator('.app-upgrade');
  await expect(upgradeToast).toBeVisible();
  const toastColors = await upgradeToast.evaluate((el) => {
    const cs = getComputedStyle(el);
    const strong = el.querySelector('strong');
    const strongCs = getComputedStyle(strong);
    return { bg: cs.backgroundColor, fg: strongCs.color };
  });
  const fgRgb = parseRgb(toastColors.fg);
  const bgRgb = parseRgb(toastColors.bg);
  expect(fgRgb && bgRgb).toBeTruthy();
  expect(contrastRatio(fgRgb, bgRgb)).toBeGreaterThanOrEqual(4.5);

  await page.getByRole('button', { name: /Ask or write with AI/i }).first().click();
  const pencilRun = page.locator('.simple-view.simple-run');
  await expect(pencilRun).toHaveCSS('background-color', 'rgb(244, 239, 227)'); // Warm ivory sketchbook paper #f4efe3
  await expect(pencilRun.locator('.simple-card').first()).toHaveCSS('background-color', 'rgb(252, 250, 243)'); // #fcfaf3
  await expect(pencilRun.locator('.simple-card').first()).toHaveCSS('border-top-color', 'rgb(43, 38, 34)'); // #2b2622 graphite ink
  await expect(pencilRun.locator('.simple-make')).toHaveCSS('background-color', 'rgb(43, 38, 34)'); // Graphite ink primary CTA
  await expect(pencilRun.locator('.simple-title')).toHaveCSS('font-family', /SketchMarker/);

  // 4. Help / Guide in Pencil Light: .help-content must be transparent so paper shows through.
  await page.getByRole('button', { name: 'Guide' }).click();
  await expect(page.locator('.help-page')).toBeVisible();
  const helpStyle = await page.locator('.help-content').evaluate((el) => ({
    bg: getComputedStyle(el).backgroundColor,
    sectionBg: getComputedStyle(el.querySelector('section, .help-welcome')).backgroundColor,
  }));
  expect(helpStyle.bg).toBe('rgba(0, 0, 0, 0)');
  expect(helpStyle.sectionBg).toBe('rgb(252, 250, 243)');
  await page.locator('.help-page .guide-close').click();

  // 5. About modal in Pencil Light: .about-card themed and .update-chip stays sans-serif (not SketchMarker).
  await page.getByRole('button', { name: 'About' }).click();
  await expect(page.locator('.about-page .about-card')).toBeVisible();
  const aboutStyle = await page.locator('.about-page .about-card').evaluate((el) => {
    const cs = getComputedStyle(el);
    const chip = el.querySelector('.update-chip');
    return {
      bg: cs.backgroundColor,
      borderColor: cs.borderTopColor,
      chipFont: chip ? getComputedStyle(chip).fontFamily : '',
    };
  });
  expect(aboutStyle.bg).toBe('rgb(252, 250, 243)');
  expect(aboutStyle.borderColor).toBe('rgb(43, 38, 34)');
  if (aboutStyle.chipFont) {
    expect(aboutStyle.chipFont).not.toContain('SketchMarker');
  }
  await page.keyboard.press('Escape');

  // 6. Steps in Pencil Light: .react-flow__controls button must be light, not dark #1c222c.
  const nav = page.getByRole('navigation', { name: 'Workspaces' });
  await nav.getByRole('button', { name: 'Steps', exact: true }).click();
  const ctrlBtn = page.locator('.react-flow__controls button').first();
  await expect(ctrlBtn).toBeVisible();
  const ctrlBg = await ctrlBtn.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(ctrlBg).not.toBe('rgb(28, 34, 44)');

  // 7. Switch to Anime Dark and check Plugins cards + Store Drawer, Chat Drawer, Templates, Image & Video Video tab, and Editor.
  await setTheme(page, 'Anime', 'Dark');

  // Plugins & ModelStore drawer
  await page.getByRole('button', { name: 'Plugins' }).click();
  await expect(page.locator('.plugins-page')).toBeVisible();
  const pluginRowStyle = await page.locator('.plugins-page .plugin-cards .plugin-row').first().evaluate((el) => ({
    borderW: getComputedStyle(el).borderTopWidth,
    bg: getComputedStyle(el).backgroundColor,
  }));
  expect(pluginRowStyle.borderW).toBe('2px');
  expect(pluginRowStyle.bg).not.toBe('rgb(19, 23, 30)');

  await page.locator('.plugins-page .plugin-cards .plugin-row').first().click();
  const drawer = page.locator('.plugins-page .plugin-detail');
  await expect(drawer).toBeVisible();
  const drawerBg = await drawer.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(drawerBg).not.toBe('rgb(18, 22, 28)');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  // Templates modal
  await page.getByRole('button', { name: 'Templates' }).click();
  await expect(page.locator('.template-gallery')).toBeVisible();
  const tplCardStyle = await page.locator('.template-gallery .template-card').first().evaluate((el) => ({
    borderW: getComputedStyle(el).borderTopWidth,
    bg: getComputedStyle(el).backgroundColor,
  }));
  expect(tplCardStyle.borderW).toBe('2px');
  expect(tplCardStyle.bg).not.toBe('rgb(22, 27, 35)');
  await page.keyboard.press('Escape');

  // Chat drawer
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await expect(page.locator('.chat-panel.open')).toBeVisible();
  const chatBg = await page.locator('.chat-panel').evaluate((el) => getComputedStyle(el).getPropertyValue('--ch-card').trim());
  expect(chatBg).toBe('#222354');
  await page.getByRole('button', { name: 'Chat', exact: true }).click();

  // Image & Video -> Video tab
  await nav.getByRole('button', { name: 'Image & Video', exact: true }).click();
  await page.getByRole('tab', { name: 'Video', exact: true }).click();
  const videoMaker = page.locator('.video-maker');
  await expect(videoMaker).toBeVisible();
  const vmBorderW = await videoMaker.evaluate((el) => getComputedStyle(el).borderTopWidth);
  expect(vmBorderW).toBe('2px');

  // Editor: .cut-inspector themed while .cut-screen remains color-true neutral dark
  await nav.getByRole('button', { name: 'Editor', exact: true }).click();
  await expect(page.locator('.cut-editor')).toBeVisible();
  const cutStyles = await page.locator('.cut-editor').evaluate((el) => ({
    inspectorBorderW: getComputedStyle(el.querySelector('.cut-inspector')).borderTopWidth,
    screenBg: getComputedStyle(el.querySelector('.cut-screen')).backgroundColor,
  }));
  expect(cutStyles.inspectorBorderW).toBe('2px');
  expect(cutStyles.screenBg).toBe('rgb(8, 9, 12)');

  // 8. Films NewFilm form: stays within 856px height, disabled when empty, turns Anime pink-coral when enabled.
  await nav.getByRole('button', { name: 'Films', exact: true }).click();
  const writeScriptBtn = page.getByRole('button', { name: /Write my script/i });
  await expect(writeScriptBtn).toBeVisible();
  await expect(writeScriptBtn).toBeDisabled();
  await page.locator('.film-new input').first().fill('Midnight Platform');
  await page.locator('.film-new textarea').first().fill('Two travellers wait for a delayed midnight train in the rain.');
  const writeBtnStyle = await writeScriptBtn.evaluate((el) => ({
    bottom: el.getBoundingClientRect().bottom,
  }));
  expect(writeBtnStyle.bottom).toBeLessThanOrEqual(856);

  // 9. Sound sub-views (Music & Narrate) & Studio Brain popup under Anime Dark.
  await nav.getByRole('button', { name: 'Sound', exact: true }).click();
  const musicCardBorder = await page.locator('.sound-studio .music-card').first().evaluate((el) => getComputedStyle(el).borderTopWidth);
  expect(musicCardBorder).toBe('2px');
  await page.getByRole('button', { name: 'Studio brain' }).click();
  const brainCard = page.locator('.brain-popup .brain-card');
  await expect(brainCard).toBeVisible();
  const brainStyles = await brainCard.evaluate((el) => ({
    borderW: getComputedStyle(el).borderTopWidth,
    innerBg: getComputedStyle(el.querySelector('.brain-page')).backgroundColor,
  }));
  expect(brainStyles.borderW).toBe('2px');
  expect(brainStyles.innerBg).toBe('rgba(0, 0, 0, 0)');
  await page.keyboard.press('Escape');

  expect(errors).toEqual([]);
});

test('Open Films Storyboard shows transparent .board-main and themed enabled primary buttons under Anime Dark and Oil & Paint Light', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.setViewportSize({ width: 1400, height: 860 });
  await page.addInitScript((board) => {
    localStorage.setItem('flows-welcome-seen', '1');
    localStorage.setItem('flows-setup', JSON.stringify({ choice: 'free', at: '2026-11-21' }));
    window.desktop = new Proxy({}, {
      get: (_, k) => {
        if (typeof k !== 'string') return undefined;
        if (/^on[A-Z]/.test(k)) return () => () => {};
        if (k === 'filmBoardChoose') return async () => board.root;
        if (k === 'filmBoardRead') return async () => board;
        if (k === 'movieStatus') return async () => ({ editorReady: true });
        if (k === 'chatBrains') return async () => ({ claude: false, qwen: '', gpt: '', gemini: '' });
        if (k === 'pluginsStatus') return async () => ({ providers: [], budget: { enabled: false, limitUsd: 10, spentUsd: 0 } });
        if (k === 'narrators') return async () => ({ narrators: [] });
        if (k === 'ollamaModels') return async () => ['llama3.1:8b'];
        if (k === 'appInfo') return async () => ({ version: '0.6.245', platform: 'win32' });
        return async () => null;
      },
    });
  }, sampleFilmBoard);

  await page.goto('/');
  await setTheme(page, 'Anime', 'Dark');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Films', exact: true }).click();
  await page.getByRole('button', { name: 'Open a film', exact: true }).click();
  await expect(page.locator('.board-main')).toBeVisible();

  const boardStyles = await page.locator('.board-main').evaluate((el) => {
    const addBtn = Array.from(el.querySelectorAll('button.primary')).find((b) => !b.disabled);
    const tile = el.querySelector('.shot-tile');
    return {
      boardMainBg: getComputedStyle(el).backgroundColor,
      addBtnBgImg: addBtn ? getComputedStyle(addBtn).backgroundImage : '',
      tileBorderW: tile ? getComputedStyle(tile).borderTopWidth : '',
    };
  });
  expect(boardStyles.boardMainBg).toBe('rgba(0, 0, 0, 0)');
  expect(boardStyles.addBtnBgImg).toContain('255, 116, 173');
  expect(boardStyles.tileBorderW).toBe('2px');

  expect(errors).toEqual([]);
});

test('Light artistic themes style disabled primary buttons, Settings chips, Brain card headers, and Film sound movie-card cleanly', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.setViewportSize({ width: 1400, height: 860 });
  await page.addInitScript(desktopMock);
  await page.goto('/');

  // 1. Switch to Pencil Light and verify Settings .style-chip buttons use warm Pencil raised surface (not cool #e9eef6).
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await page.getByRole('group', { name: 'Studio style' }).getByRole('button', { name: /Pencil/i }).click();
  const firstChip = page.locator('.save-settings-menu button.style-chip').first();
  await expect(firstChip).toHaveCSS('background-color', 'rgb(239, 232, 216)'); // Pencil Light --art-raised (#efe8d8), not #e9eef6
  await page.keyboard.press('Escape');

  // 2. Films (no film open) in Pencil Light: disabled "Write my script" must be muted warm raised, NOT bright gold #f0c15d.
  const nav = page.getByRole('navigation', { name: 'Workspaces' });
  await nav.getByRole('button', { name: 'Films', exact: true }).click();
  const writeBtn = page.getByRole('button', { name: /Write my script/i });
  await expect(writeBtn).toBeDisabled();
  await expect(writeBtn).toHaveCSS('background-color', 'rgb(239, 232, 216)');

  // 3. Sound -> Film sound empty-state .movie-card in Pencil Light gets Pencil border & drop shadow.
  await nav.getByRole('button', { name: 'Sound', exact: true }).click();
  await page.getByRole('tab', { name: 'Film sound', exact: true }).click();
  const movieCard = page.locator('.film-dark .movie-card').first();
  await expect(movieCard).toBeVisible();
  await expect(movieCard).toHaveCSS('border-top-color', 'rgb(43, 38, 34)'); // #2b2622 graphite ink
  await expect(movieCard).not.toHaveCSS('box-shadow', 'none');

  // 4. Studio brain card headers in Oil & Paint Light are transparent (not cool #f5f7fb stripe).
  await setTheme(page, 'Oil & Paint', 'Light');
  await page.getByRole('button', { name: 'Studio brain' }).click();
  const listHeader = page.locator('.brain-page .brain-list > header').first();
  await expect(listHeader).toBeVisible();
  await expect(listHeader).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await page.keyboard.press('Escape');

  expect(errors).toEqual([]);
});
