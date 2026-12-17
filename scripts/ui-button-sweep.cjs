// Run: npx vite build, then xvfb-run -a node scripts/ui-button-sweep.cjs <scratch folder> [drag spill px, default 12] [shots]. Opens Studio in a throwaway profile.
// Every pop-up on every page, alone and with the chat, closed by its button and by Esc, with a drag-region check.
const { _electron } = require('playwright'); const fs = require('fs'); const SP = process.argv[2]; const SPILL = Number(process.argv[3] || 12);
const TOOLS = {
  chat: { open: '.bar-tool:has-text("Chat")', shown: '.chat-panel.open', close: '.chat-panel [aria-label="Close the chat"]', esc: true },
  plugins: { open: '.bar-tool:has-text("Plugins")', shown: '.plugins-page', close: '.plugins-page button[aria-label="Close"]', esc: true },
  templates: { open: '.bar-tool[aria-label="Ready-made flows"]', shown: '.gallery-backdrop', close: '.gallery-close', esc: true },
  about: { open: '.bar-tool[aria-label="About AnythingO Studio"]', shown: '.about-card', close: '.about-close', esc: true },
  guide: { open: '.bar-tool:has-text("Guide")', shown: '.help-page', close: '.guide-close', esc: true },
  scene: { open: '.bar-tool[aria-label="Scene studio: 3D layout"]', shown: '.scene-studio:visible', close: '.ss-back', esc: true },
  settings: { open: 'header .bar-tools .settings-btn', shown: 'header .save-settings-menu', close: 'header .bar-tools .settings-btn', esc: true },
  file: { open: '.file-menu-btn', shown: '.file-menu [role="menu"]', close: '.file-menu-btn', esc: true },
};
const PAGES = ['Make', 'Steps', 'Films', 'Studio'];
const SHOTS = process.argv[4] === 'shots';
// Electron's rule: the last element in page order with an app-region that covers a point decides it (z-index ignored).
// Drag areas are grown by SPILL px, as Windows display scaling can make them reach past their box.
const regionAt = (sel, spill) => {
  const el = [...document.querySelectorAll(sel)].find((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden');
  if (!el) return 'missing';
  const r = el.getBoundingClientRect();
  const pts = [[r.left + r.width / 2, r.top + r.height / 2], [r.left + 3, r.top + 3], [r.right - 3, r.bottom - 3]];
  const regions = [];
  for (const e of document.querySelectorAll('*')) {
    const cs = getComputedStyle(e); const v = cs.getPropertyValue('app-region') || cs.webkitAppRegion;
    if ((v !== 'drag' && v !== 'no-drag') || cs.visibility === 'hidden' || cs.display === 'none') continue;
    for (const b of e.getClientRects()) if (b.width && b.height) regions.push({ v, b, g: v === 'drag' ? spill : 0, who: (e.className && String(e.className).split(' ')[0]) || e.tagName });
  }
  const bad = [];
  for (const [x, y] of pts) {
    let last = null;
    for (const g of regions) if (x >= g.b.left - g.g && x <= g.b.right + g.g && y >= g.b.top - g.g && y <= g.b.bottom + g.g) last = g;
    if (last?.v === 'drag') bad.push(last.who);
  }
  return bad.length ? `DRAG(${[...new Set(bad)].join(',')})` : 'ok';
};
(async () => {
  const ud = `${SP}/sw${Date.now()}`; fs.mkdirSync(ud, { recursive: true });
  const app = await _electron.launch({ executablePath: '/home/user/anythingoflow/node_modules/electron/dist/electron', args: ['/home/user/anythingoflow', '--no-sandbox', `--user-data-dir=${ud}`] });
  const p = await app.firstWindow(); p.setDefaultTimeout(3000); await p.setViewportSize({ width: 1280, height: 760 }); await p.waitForTimeout(2500);
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  const seen = async (t) => (await p.locator(TOOLS[t].shown).count()) > 0;
  const closeAll = async () => { for (let i = 0; i < 4; i += 1) { await p.keyboard.press('Escape'); await p.waitForTimeout(120); } for (const t of ['scene']) if (await seen(t)) await p.locator(TOOLS[t].close).click().catch(() => {}); };
  const page = async (name) => { await p.locator('.workspace-tab', { hasText: name }).click({ force: true }); await p.waitForTimeout(500); };
  const open = async (t) => { await p.locator(TOOLS[t].open).first().click({ timeout: 2500 }); await p.waitForTimeout(450); return seen(t); };
  const rows = []; let fails = 0;
  const check = async (pg, before, t, how) => {
    await closeAll(); await page(pg);
    let note = '';
    try {
      if (before && !(await open(before))) note += `${before} did not open; `;
      if (!(await open(t))) { rows.push([pg, before || '-', t, how, 'FAIL: did not open']); fails += 1; return; }
      if (before === 'settings' && t !== 'file' && await seen('settings')) note += 'Settings stayed open; ';
      const region = await p.evaluate(([s, g]) => (0, eval)(`(${s})`)(...g), [regionAt.toString(), [TOOLS[t].close, SPILL]]);
      if (how === 'button') await p.locator(TOOLS[t].close).first().click({ timeout: 2500 }); else await p.keyboard.press('Escape');
      await p.waitForTimeout(400);
      const still = await seen(t);
      const ok = !still && !note && (how === 'esc' || region === 'ok');
      if (!ok) fails += 1;
      rows.push([pg, before || '-', t, how, `${ok ? 'ok' : 'FAIL'}${still ? ' still open' : ''}${how === 'button' ? ` region=${region}` : ''}${note ? ` (${note})` : ''}`]);
    } catch (e) { fails += 1; rows.push([pg, before || '-', t, how, `FAIL: ${e.message.split('\n')[0].slice(0, 90)}`]); }
  };
  const t0 = Date.now();
  for (const pg of PAGES) for (const t of Object.keys(TOOLS)) for (const before of [null, ...(t === 'chat' ? ['plugins', 'guide', 'settings'] : t === 'settings' ? ['chat'] : ['chat', 'settings'])]) {
    await check(pg, before, t, 'button');
    if (TOOLS[t].esc) await check(pg, before, t, 'esc');
  }
  console.log('main cases', rows.length, 'fails', fails, 'secs', Math.round((Date.now() - t0) / 1000));
  console.log(rows.filter((r) => /FAIL|DRAG/.test(r[4])).map((r) => r.join(' | ')).join('\n'));
  for (const pg of PAGES) { await closeAll(); await page(pg); await open('about'); await p.mouse.click(30, 700); await p.waitForTimeout(300); rows.push([pg, '-', 'about', 'click outside', (await seen('about')) ? 'FAIL still open' : 'ok']); }
  // Make page: Start from a template, with the chat open first.
  await closeAll(); await page('Make'); await open('chat');
  const startBtn = p.getByText('Start from a template').first();
  const covered = await startBtn.evaluate((el) => { const r = el.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !el.contains(top); });
  rows.push(['Make', 'chat', 'Start from a template button', 'visible', covered ? 'NOTE: hidden behind the chat panel at this window size' : 'ok']);
  await startBtn.evaluate((el) => el.closest('button')?.click() || el.click()); await p.waitForTimeout(500);
  const tplRegion = await p.evaluate(([s, g]) => (0, eval)(`(${s})`)(...g), [regionAt.toString(), ['.gallery-close', SPILL]]);
  await p.locator('.gallery-close').click(); await p.waitForTimeout(300);
  rows.push(['Make', 'chat', 'Start from a template', 'button', `${(await p.locator('.gallery-backdrop').count()) ? 'FAIL still open' : 'ok'} region=${tplRegion}`]);
  if (SHOTS) for (const pg of PAGES) { await closeAll(); await page(pg); await open('chat'); await p.screenshot({ path: SP + '/dock-' + pg + '.png' }); }
  // The chat's own buttons with everything around them.
  await closeAll(); await page('Films'); await open('chat');
  for (const sel of ['.chat-panel [aria-label="New chat"]', '.chat-pick-btn', '.chat-send']) rows.push(['Films', 'chat', sel, 'region', await p.evaluate(([s, g]) => (0, eval)(`(${s})`)(...g), [regionAt.toString(), [sel, SPILL]])]);
  await p.locator('.chat-pick-btn').click(); await p.waitForTimeout(250);
  rows.push(['Films', 'chat', 'who-answers menu', 'open', (await p.locator('.chat-pick-menu').count()) ? 'ok' : 'FAIL']);
  await p.keyboard.press('Escape'); await p.waitForTimeout(250);
  rows.push(['Films', 'chat', 'who-answers menu', 'esc', `${(await p.locator('.chat-pick-menu').count()) ? 'FAIL' : 'ok'}, chat still open: ${(await seen('chat')) ? 'yes' : 'no'}`]);
  const out = ['| Page | Opened first | Pop-up | Closed by | Result |', '|---|---|---|---|---|', ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');
  fs.writeFileSync(`${SP}/sweep-result-${SPILL}.md`, out);
  console.log(`cases ${rows.length}, failures ${fails + rows.filter((r) => /FAIL|DRAG/.test(r[4]) && r[3] !== 'button' && r[3] !== 'esc').length}`);
  console.log(rows.filter((r) => /FAIL|DRAG/.test(r[4])).map((r) => r.join(' | ')).join('\n'));
  console.log('page errors', errs.slice(0, 3));
  await app.close();
})().catch(e => { console.error(e.message); process.exit(1); });
