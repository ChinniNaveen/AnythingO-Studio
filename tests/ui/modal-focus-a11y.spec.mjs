import { test, expect } from '@playwright/test';

const installDesktop = () => {
  localStorage.setItem('flows-welcome-seen', '1');
  localStorage.setItem('flows-setup', JSON.stringify({ choice: 'free', at: '2026-11-24' }));

  const brain = {
    version: 1,
    facts: [{ id: 'f1', text: 'Sky wears a red coat.', area: 'pictures', about: 'Sky', source: 'You', date: '2026-11-24', paused: false, seeded: false, used: 0 }],
    rules: [{ id: 'r1', text: 'Keep lighting warm at dusk.', area: 'all', about: '', source: 'You', date: '2026-11-24', paused: false, seeded: false, used: 1 }],
    verdicts: [],
    decisions: [],
  };

  const calls = {
    appAbout: async () => ({
      version: '0.6.265',
      pluginList: 3,
      pluginListDate: '24 Nov 2026',
      upgrade: '',
      ffmpeg: 'C:\\ffmpeg\\ffmpeg.exe',
      platform: 'win32',
      arch: 'x64',
      electron: '38.8.6',
      chromium: '140',
      node: '22',
      settings: 'C:\\Users\\test\\AppData\\Roaming\\Flows',
      films: 'D:\\Films',
    }),
    appUpgradeSource: async () => ({ folder: '' }),
    appUpgradeCheck: async () => null,
    appSourceCheck: async () => ({ version: '0.6.265', current: '0.6.265', upToDate: true }),
    cacheStatus: async () => ({ bytes: 0, parts: [] }),
    storageAnalyze: async () => ({ totalBytes: 0, groups: [] }),
    pluginStatus: async () => ({
      encryptionAvailable: true,
      budget: { enabled: false, limit: 25, reserved: 0 },
      providers: [
        { id: 'openai', name: 'OpenAI', installed: true, enabled: true, hasKey: true, local: false, keyless: false },
        { id: 'gemini', name: 'Gemini', installed: false, enabled: false, hasKey: false, local: false, keyless: false },
      ],
    }),
    pluginCatalog: async () => ({ catalog: null, updates: [] }),
    studioStatus: async () => ({ tools: [] }),
    modelsFolderStatus: async () => ({ chosen: { folder: 'D:\\Models' }, places: [] }),
    modelPacksStatus: async () => ({ packs: [], computer: {}, online: [], installing: '' }),
    flowsAccountStatus: async () => ({ open: false }),
    agentBridgeStatus: async () => ({ server: 'server.mjs', clients: {} }),
    chatgptStatus: async () => ({ connected: false }),
    googleStatus: async () => ({ connected: false }),
    youtubeStatus: async () => ({}),
    brainRead: async () => ({ root: '', filmName: '', studio: brain, film: null, problem: '' }),
    brainChange: async () => ({ scope: 'studio', brain }),
    chatBrains: async () => ({ claude: true, qwen: '', locals: [], gpt: '', gemini: '' }),
    chatSend: async () => ({ sessionId: 'test-session' }),
    chatStop: async () => true,
    chatAnswer: async () => true,
  };

  window.desktop = new Proxy(calls, {
    get: (target, prop) => {
      if (prop in target) return target[prop];
      if (typeof prop === 'string' && /^on[A-Z]/.test(prop)) return () => () => {};
      return async () => null;
    },
  });
};

const TABBABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  'audio[controls]',
  'video[controls]',
  '[contenteditable]:not([contenteditable="false"])',
  'details > summary:first-of-type',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

async function getDialogTabbablesCount(dialog) {
  return dialog.evaluate((root, sel) => {
    return [...root.querySelectorAll(sel)].filter((el) => {
      if (!(el instanceof HTMLElement) || el.tabIndex < 0) return false;
      if (el.hasAttribute('disabled') || el.closest('fieldset[disabled]')) return false;
      if (el.hidden || el.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
      const closedDetails = el.closest('details:not([open])');
      if (closedDetails && !(el.tagName === 'SUMMARY' && el.parentElement === closedDetails)) return false;
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
      return el.getClientRects().length > 0;
    }).length;
  }, TABBABLE_SELECTOR);
}

async function activeState(page, dialog, triggerLabel) {
  return page.evaluate(({ sel, label }) => {
    const dlg = document.querySelector('[role="dialog"][aria-modal="true"]');
    const active = document.activeElement;
    const header = document.querySelector('header.app-shell-header');
    const trigger = [...document.querySelectorAll('header.app-shell-header button')].find(
      (btn) => btn.getAttribute('aria-label') === label,
    );
    const list = dlg
      ? [...dlg.querySelectorAll(sel)].filter((el) => {
          if (!(el instanceof HTMLElement) || el.tabIndex < 0) return false;
          if (el.hasAttribute('disabled') || el.closest('fieldset[disabled]')) return false;
          if (el.hidden || el.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
          const closedDetails = el.closest('details:not([open])');
          if (closedDetails && !(el.tagName === 'SUMMARY' && el.parentElement === closedDetails)) return false;
          const style = getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
          return el.getClientRects().length > 0;
        })
      : [];
    return {
      hasDialog: Boolean(dlg),
      insideDialog: Boolean(dlg && active && dlg.contains(active)),
      isFirst: Boolean(list.length && active === list[0]),
      isLast: Boolean(list.length && active === list[list.length - 1]),
      headerInert: Boolean(header?.inert),
      backgroundInert: Boolean(document.querySelector('.app > main')?.inert),
      onTrigger: Boolean(trigger && active === trigger),
      activeTag: active?.tagName || '',
      activeLabel: active?.getAttribute?.('aria-label') || active?.textContent?.trim()?.slice(0, 40) || '',
    };
  }, { sel: TABBABLE_SELECTOR, label: triggerLabel });
}

const MODAL_CASES = [
  { trigger: 'Guide', dialogName: 'Learn how to use the app', closeLabel: 'Close guide', keepsHeader: true },
  { trigger: 'Plugins', dialogName: 'Plugins', closeLabel: 'Close', keepsHeader: true },
  { trigger: 'Studio brain', dialogName: 'Studio brain', closeLabel: 'Close the brain', keepsHeader: false },
  { trigger: 'About AnythingO Studio', dialogName: 'About AnythingO Studio', closeLabel: 'Close', keepsHeader: false },
  { trigger: 'Templates', dialogName: 'Start from a template', closeLabel: 'Close templates', keepsHeader: false },
];

for (const { trigger, dialogName, closeLabel, keepsHeader } of MODAL_CASES) {
  test(`${trigger} dialog traps Tab/Shift+Tab, marks background inert, and restores focus`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(installDesktop);
    await page.setViewportSize({ width: 1366, height: 820 });
    await page.goto('/');

    const triggerBtn = page.getByRole('button', { name: trigger, exact: true });
    const dialog = page.getByRole('dialog', { name: dialogName, exact: true });

    // 1. Open with keyboard Enter, verify focus enters dialog, background becomes inert, Tab/Shift+Tab cycle inside.
    await triggerBtn.focus();
    await page.keyboard.press('Enter');
    await expect(dialog).toBeVisible();
    await expect.poll(async () => (await activeState(page, dialog, trigger)).insideDialog).toBe(true);
    const openedState = await activeState(page, dialog, trigger);
    expect(openedState.backgroundInert).toBe(true);
    expect(openedState.headerInert).toBe(!keepsHeader);

    const steps = Math.min(await getDialogTabbablesCount(dialog), 8);
    for (let i = 0; i < steps + 2; i += 1) {
      await page.keyboard.press('Tab');
      const state = await activeState(page, dialog, trigger);
      expect(state.insideDialog, `${trigger}: forward Tab step ${i} stayed inside dialog (was ${state.activeTag}:${state.activeLabel})`).toBe(true);
    }

    // Wrap forward from last tabbable -> first tabbable.
    await dialog.evaluate((dlg, sel) => {
      const list = [...dlg.querySelectorAll(sel)].filter((el) => {
        if (!(el instanceof HTMLElement) || el.tabIndex < 0) return false;
        if (el.hasAttribute('disabled') || el.closest('fieldset[disabled]')) return false;
        if (el.hidden || el.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
        const closedDetails = el.closest('details:not([open])');
        if (closedDetails && !(el.tagName === 'SUMMARY' && el.parentElement === closedDetails)) return false;
        const style = getComputedStyle(el);
        return style.display !== 'none' && style.visibility !== 'hidden' && style.visibility !== 'collapse' && el.getClientRects().length > 0;
      });
      list[list.length - 1]?.focus();
    }, TABBABLE_SELECTOR);
    await page.keyboard.press('Tab');
    expect((await activeState(page, dialog, trigger)).isFirst).toBe(true);

    // Wrap backward from first tabbable -> last tabbable via Shift+Tab.
    await page.keyboard.press('Shift+Tab');
    let state = await activeState(page, dialog, trigger);
    expect(state.insideDialog).toBe(true);
    expect(state.isLast).toBe(true);
    await page.keyboard.press('Shift+Tab');
    expect((await activeState(page, dialog, trigger)).insideDialog).toBe(true);

    // Escape closes and returns focus to opening button.
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    state = await activeState(page, dialog, trigger);
    expect(state.backgroundInert).toBe(false);
    expect(state.headerInert).toBe(false);
    expect(state.onTrigger, `${trigger}: Escape restored focus to trigger (got ${state.activeTag}:${state.activeLabel})`).toBe(true);

    // 2. Open with pointer click, check focus trap, dismiss with close icon, verify focus restored.
    await triggerBtn.click();
    await expect(dialog).toBeVisible();
    await expect.poll(async () => (await activeState(page, dialog, trigger)).insideDialog).toBe(true);
    await page.keyboard.press('Tab');
    expect((await activeState(page, dialog, trigger)).insideDialog).toBe(true);
    await page.keyboard.press('Shift+Tab');
    expect((await activeState(page, dialog, trigger)).insideDialog).toBe(true);

    await dialog.getByRole('button', { name: closeLabel, exact: true }).click();
    await expect(dialog).toHaveCount(0);
    state = await activeState(page, dialog, trigger);
    expect(state.backgroundInert).toBe(false);
    expect(state.headerInert).toBe(false);
    expect(state.onTrigger, `${trigger}: close icon restored focus to trigger (got ${state.activeTag}:${state.activeLabel})`).toBe(true);
    expect(errors).toEqual([]);
  });
}

test('Templates restores focus to Templates button on immediate Escape, after tabbing to All templates, and on close icon', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(installDesktop);
  await page.setViewportSize({ width: 1366, height: 820 });
  await page.goto('/');

  const templatesBtn = page.getByRole('button', { name: 'Templates', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Start from a template', exact: true });

  // Open via Enter -> search box focused -> immediate Escape.
  await templatesBtn.focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.gallery-search')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(templatesBtn).toBeFocused();

  // Open via Enter -> Tab to All templates -> Escape.
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.gallery-search')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: /All templates/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(templatesBtn).toBeFocused();

  // Open via Enter -> Close icon.
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Close templates', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(templatesBtn).toBeFocused();
  expect(errors).toEqual([]);
});

test('Plugins detail drawer closes on first Escape back to row, then second Escape restores Plugins button', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(installDesktop);
  await page.setViewportSize({ width: 1366, height: 820 });
  await page.goto('/');

  const pluginsBtn = page.getByRole('button', { name: 'Plugins', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Plugins', exact: true });

  await pluginsBtn.focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();

  const row = dialog.locator('.plugin-row').filter({ hasText: 'OpenAI' });
  await row.click();
  await expect(dialog.getByRole('main', { name: 'Plugin details' })).toBeVisible();
  await page.keyboard.press('Tab');
  expect((await activeState(page, dialog, 'Plugins')).insideDialog).toBe(true);

  await page.keyboard.press('Escape');
  await expect(dialog.getByRole('main', { name: 'Plugin details' })).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(row).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(pluginsBtn).toBeFocused();
  expect(errors).toEqual([]);
});

test('Settings popover remains non-modal and separate from modal dialogs', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(installDesktop);
  await page.setViewportSize({ width: 1366, height: 820 });
  await page.goto('/');

  const settingsBtn = page.getByRole('button', { name: 'Settings', exact: true });
  await settingsBtn.focus();
  await page.keyboard.press('Enter');

  await expect(page.getByRole('group', { name: 'Settings', exact: true })).toBeVisible();
  await expect(page.locator('[role="dialog"][aria-modal="true"]')).toHaveCount(0);
  expect(await page.evaluate(() => Boolean(document.querySelector('header.app-shell-header')?.inert))).toBe(false);

  await page.keyboard.press('Escape');
  await expect(page.getByRole('group', { name: 'Settings', exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Opening Plugins or Guide keeps the top header interactive to switch tabs and tools directly', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(installDesktop);
  await page.setViewportSize({ width: 1366, height: 820 });
  await page.goto('/');

  const nav = page.getByRole('navigation', { name: 'Workspaces', exact: true });
  const pluginsDialog = page.getByRole('dialog', { name: 'Plugins', exact: true });
  const guideDialog = page.getByRole('dialog', { name: 'Learn how to use the app', exact: true });
  const templatesDialog = page.getByRole('dialog', { name: 'Start from a template', exact: true });

  // Open Plugins -> click 3D Studio workspace tab directly.
  await page.getByRole('button', { name: 'Plugins', exact: true }).click();
  await expect(pluginsDialog).toBeVisible();
  await nav.getByRole('button', { name: '3D Studio', exact: true }).click();
  await expect(pluginsDialog).toHaveCount(0);
  await expect(page.locator('.scene-studio')).toBeVisible();

  // Open Plugins again -> click Films workspace tab directly.
  await page.getByRole('button', { name: 'Plugins', exact: true }).click();
  await expect(pluginsDialog).toBeVisible();
  await nav.getByRole('button', { name: 'Films', exact: true }).click();
  await expect(pluginsDialog).toHaveCount(0);

  // Open Plugins -> click Guide -> click Plugins -> click Templates -> close Templates.
  await page.getByRole('button', { name: 'Plugins', exact: true }).click();
  await expect(pluginsDialog).toBeVisible();
  await page.getByRole('button', { name: 'Guide', exact: true }).click();
  await expect(pluginsDialog).toHaveCount(0);
  await expect(guideDialog).toBeVisible();

  await page.getByRole('button', { name: 'Plugins', exact: true }).click();
  await expect(guideDialog).toHaveCount(0);
  await expect(pluginsDialog).toBeVisible();

  // Open Settings popover right from Plugins without losing interactivity.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Settings', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Templates', exact: true }).click();
  await expect(pluginsDialog).toHaveCount(0);
  await expect(templatesDialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(templatesDialog).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Bottom-right Chat launcher opens, shifts beside drawer, closes, and stays interactive over Plugins and Guide', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(installDesktop);
  await page.setViewportSize({ width: 1366, height: 820 });
  await page.goto('/');

  await expect(page.locator('header.app-shell-header').getByRole('button', { name: 'Chat', exact: true })).toHaveCount(0);

  const chatFab = page.locator('.chat-fab');
  await expect(chatFab).toBeVisible();
  await expect(page.getByRole('button', { name: 'Chat', exact: true })).toHaveCount(1);

  const viewport = page.viewportSize();
  const closedRect = await chatFab.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
  });
  expect(closedRect.right).toBeGreaterThan(viewport.width - 60);
  expect(closedRect.bottom).toBeGreaterThan(viewport.height - 60);

  await chatFab.click();
  const chatPanel = page.locator('.chat-panel.open');
  await expect(chatPanel).toBeVisible();
  await expect(chatFab).toHaveClass(/\bis-open\b/);

  await expect.poll(async () => chatFab.evaluate((el) => el.getBoundingClientRect().right)).toBeLessThan(closedRect.right - 200);
  const openRect = await chatFab.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
  });
  expect(openRect.right).toBeLessThan(closedRect.right);

  await chatFab.click();
  await expect(page.locator('.chat-panel.open')).toHaveCount(0);
  await expect(chatFab).not.toHaveClass(/\bis-open\b/);

  await page.getByRole('button', { name: 'Plugins', exact: true }).click();
  const pluginsDialog = page.getByRole('dialog', { name: 'Plugins', exact: true });
  await expect(pluginsDialog).toBeVisible();
  expect(await chatFab.evaluate((el) => Boolean(el.inert || el.closest('[inert]')))).toBe(false);
  await chatFab.click();
  await expect(pluginsDialog).toHaveCount(0);
  await expect(chatPanel).toBeVisible();

  await chatFab.click();
  await expect(page.locator('.chat-panel.open')).toHaveCount(0);

  await page.getByRole('button', { name: 'Guide', exact: true }).click();
  const guideDialog = page.getByRole('dialog', { name: 'Learn how to use the app', exact: true });
  await expect(guideDialog).toBeVisible();
  expect(await chatFab.evaluate((el) => Boolean(el.inert || el.closest('[inert]')))).toBe(false);
  await chatFab.click();
  await expect(guideDialog).toHaveCount(0);
  await expect(chatPanel).toBeVisible();

  expect(errors).toEqual([]);
});
