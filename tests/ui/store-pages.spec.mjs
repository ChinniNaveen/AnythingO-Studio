import { test, expect } from '@playwright/test';

// #226 part 3: ComfyUI and other tools on this computer, Claude Code and Codex, and YouTube have the same page as a
// model or an online plugin: a head with a picture and the main button, tabs, and facts down the side.

// Our pictures folder answers "not there" unless a test says otherwise, so a picture uploaded later can't change a result.
test.beforeEach(async ({ page }) => { await page.route('https://studio-assets.example.invalid/**', (route) => route.fulfill({ status: 404, body: '' })); });

const open = async (page, query = '?plugins&tools', size = { width: 1366, height: 768 }) => {
  await page.setViewportSize(size);
  await page.goto(`/tests/ui-fixtures/models.html${query}`);
  await expect(page.getByText('MODELS ON THIS PC')).toBeVisible();
};
const detail = (page) => page.getByRole('main', { name: 'Plugin details' });
const facts = (page) => detail(page).getByRole('complementary', { name: 'Facts' });
const settled = (page) => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
// by the row's own name: the "Add or change tools" row also says ComfyUI in its note
const row = (page, name) => page.locator('.plugin-row').filter({ has: page.locator('strong').getByText(name, { exact: true }) });
const calls = (page) => page.evaluate(() => window.modelCalls);
// Every box inside Plugins that would scroll sideways (Plugins is position:fixed, so each box is measured on its own).
const sideways = (page) => page.evaluate(() => [...document.querySelectorAll('.plugins-page, .plugins-page *')]
  .filter((el) => el.scrollWidth > el.clientWidth + 1 && !['visible', 'clip'].includes(getComputedStyle(el).overflowX) && !el.matches('.store-tabs'))
  .map((el) => el.className));

test('ComfyUI has a store page: Start, Free GPU memory and Stop work from it', async ({ page }, testInfo) => {
  await open(page);
  await row(page, 'ComfyUI').click();
  const main = detail(page);
  await expect(main.getByRole('heading', { level: 2, name: 'ComfyUI' })).toBeVisible();
  await expect(main.locator('.store-head svg.job-art')).toBeVisible();
  await expect(main.locator('.store-by')).toHaveText('Tool on this computer · makes pictures, video and music · free');
  await expect(main.getByRole('tab')).toHaveText(['Details', 'Set up']);
  await expect(main.getByRole('tabpanel')).toContainText('Free. It runs on this computer and uses its graphics card.');
  await expect(main.locator('.store-actions')).toContainText('Stopped');
  await expect(facts(page)).toContainText('Pictures, video, lip sync, music');
  await expect(facts(page)).toContainText('http://127.0.0.1:8188/');
  await expect(facts(page)).toContainText('When a job needs it');
  await expect(facts(page).getByRole('link', { name: "ComfyUI's own page ↗" })).toHaveAttribute('href', 'https://github.com/comfyanonymous/ComfyUI');
  await expect(main.getByRole('button', { name: 'Free GPU memory' })).toHaveCount(0); // nothing to free while it is stopped
  await main.getByRole('button', { name: 'Start' }).click();
  await expect(main.getByRole('status')).toHaveText('Starting ComfyUI. ComfyUI can take a minute.');
  await expect(main.locator('.store-actions')).toContainText('Running');
  await expect(facts(page)).toContainText('Running');
  await expect(main.getByRole('button', { name: 'Start' })).toHaveCount(0);
  await main.getByRole('button', { name: 'Free GPU memory' }).click();
  await expect(main.getByRole('status')).toHaveText('Models unloaded. The graphics card memory is free.');
  await settled(page);
  await page.screenshot({ path: testInfo.outputPath('comfyui-dark.png') });
  await main.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(main.locator('.store-actions')).toContainText('Stopped');
  expect(await calls(page)).toEqual([['start', 'comfy'], ['http', 'http://127.0.0.1:8188/free'], ['stop', 'comfy']]);
});

test('when ComfyUI will not start, the page says why in plain words', async ({ page }) => {
  await open(page, '?plugins&tools&toolerror');
  await row(page, 'ComfyUI').click();
  const main = detail(page);
  await main.getByRole('button', { name: 'Start' }).click();
  await expect(main.getByRole('status')).toHaveText('ComfyUI did not start: python.exe was not found.');
  await expect(main.locator('.store-actions')).toContainText('Stopped');
  await expect(main.getByRole('button', { name: 'Start' })).toBeEnabled(); // it can be tried again
});

test('while ComfyUI is starting the head says so, offers Stop, and says it opens when it answers', async ({ page }) => {
  await open(page, '?plugins&tools&starting');
  await row(page, 'ComfyUI').click();
  const main = detail(page);
  await main.getByRole('button', { name: 'Start' }).click();
  await expect(main.locator('.store-actions')).toContainText('Starting…');
  await expect(main.getByRole('button', { name: 'Start' })).toHaveCount(0);
  await expect(main.getByRole('button', { name: 'Stop', exact: true })).toBeEnabled();
  await expect(main.getByRole('tabpanel')).toContainText('It opens here as soon as it answers.');
  await expect(main.getByRole('button', { name: 'Free GPU memory' })).toHaveCount(0); // not until it answers
});

test('ComfyUI set up shows how it starts and leads to Add or change tools', async ({ page }) => {
  await open(page);
  await row(page, 'ComfyUI').click();
  const main = detail(page);
  await main.getByRole('tab', { name: 'Set up' }).click();
  await expect(main.getByRole('tabpanel')).toContainText('Address: http://127.0.0.1:8188/');
  await expect(main.getByRole('tabpanel')).toContainText('It starts when a job needs it, or when you press Start.');
  await expect(main.getByRole('tabpanel')).toContainText('Started with: D:/ComfyUI/python_embeded/python.exe main.py --port 8188');
  await main.getByRole('button', { name: 'Add or change tools' }).click();
  await expect(main.getByRole('heading', { level: 2, name: 'Tools on this PC' })).toBeVisible();
});

test('a page that is already running and has no program can be shown here but not started or stopped', async ({ page }) => {
  await open(page);
  await row(page, 'My voice page').click();
  const main = detail(page);
  await expect(main.locator('.store-by')).toHaveText('Tool on this computer · free');
  await expect(main.locator('.store-actions')).toContainText('Running');
  await expect(main.getByRole('button', { name: 'Start' })).toHaveCount(0);
  await expect(main.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
  await expect(main.getByRole('button', { name: 'Free GPU memory' })).toHaveCount(0); // only ComfyUI has that
  await expect(facts(page)).not.toContainText('Makes'); // no claim about what someone's own tool makes
  const show = main.getByRole('button', { name: 'Show it here' });
  await expect(show).toHaveAttribute('aria-expanded', 'false');
  await show.click();
  await expect(main.getByRole('button', { name: 'Hide it' })).toHaveAttribute('aria-expanded', 'true');
  await expect(main.locator('iframe[title="My voice page"]')).toHaveAttribute('src', 'http://127.0.0.1:7860/');
  await main.getByRole('button', { name: 'Open in browser' }).click();
  await expect(main.getByRole('tabpanel')).toContainText('Nothing in AnythingO Studio. It runs on this computer.');
  await expect(main.getByRole('tabpanel')).not.toContainText('graphics card'); // no claim about someone's own tool
  await expect(main.getByRole('tabpanel')).not.toContainText('start and stop');
  await expect(facts(page)).toContainText('By you');
  await main.getByRole('tab', { name: 'Set up' }).click();
  await expect(main.getByRole('tabpanel')).toContainText('No program is set to start it.');
  await expect(main.getByRole('tabpanel')).toContainText('AnythingO Studio has no program to start it, so start it yourself.');
  await expect(main.getByRole('tabpanel')).not.toContainText('when a job needs it');
  expect(await calls(page)).toEqual([['open', 'voices']]);
});

test('Claude Code installed but not connected: the head says so and Set up connects it', async ({ page }) => {
  await open(page);
  await row(page, 'Claude Code').click();
  const main = detail(page);
  await expect(main.getByRole('heading', { level: 2, name: 'Claude Code' })).toBeVisible();
  await expect(main.locator('.store-head svg.job-art')).toBeVisible();
  await expect(main.locator('.store-by')).toHaveText('Your own AI · by Anthropic · this PC only');
  await expect(main.locator('.store-actions')).toContainText('Not connected');
  await expect(main.getByRole('tab')).toHaveText(['Details', 'Set up']);
  await expect(main.getByRole('tabpanel')).toContainText('Nothing in AnythingO Studio. Claude Code itself uses your own Anthropic plan.');
  await expect(main.getByRole('tabpanel')).toContainText('It never spends money unless you agree an amount first.');
  await expect(facts(page)).toContainText('On this PC only');
  await main.getByRole('tab', { name: 'Set up' }).click();
  await expect(main.getByRole('tabpanel')).toContainText('Claude Code is not on this PC yet.');
  await main.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(main.locator('.store-actions')).toContainText('Connected');
  await expect(main.getByRole('tabpanel')).toContainText('Start a new Claude Code chat to use it.');
  await expect(facts(page).locator('div').filter({ hasText: 'Connected' })).toContainText('Yes');
  // the command to connect by hand uses forward slashes, so it pastes into any terminal
  await main.getByText('Connect it by hand instead').click();
  await expect(main.locator('.agent-command code')).toHaveText('claude mcp add anythingo-studio -- node "C:/Program Files/AnythingO Studio/agent/server.mjs" --client claude');
  expect(await calls(page)).toEqual([['connect', 'claude']]);
});

test('3D Studio editing opt-in checkbox is off by default and persists across MCP clients', async ({ page }) => {
  await open(page);
  await row(page, 'Claude Code').click();
  const main = detail(page);
  await main.getByRole('tab', { name: 'Set up' }).click();
  const checkbox = main.getByRole('checkbox', { name: 'Allow external AI to edit open 3D scenes' });
  await expect(checkbox).toBeVisible();
  await expect(checkbox).not.toBeChecked();
  await expect(main.getByRole('tabpanel')).toContainText('Off by default for safety');
  await expect(main.getByRole('tabpanel')).toContainText('reversible edits');
  await checkbox.check();
  await expect(checkbox).toBeChecked();

  await page.keyboard.press('Escape');
  await row(page, 'Cursor').click();
  await expect(main.getByRole('tab')).toHaveText(['Details']);
  await main.getByRole('button', { name: 'Install', exact: true }).click();
  await main.getByRole('tab', { name: 'Set up' }).click();
  const cursorCheckbox = main.getByRole('checkbox', { name: 'Allow external AI to edit open 3D scenes' });
  await expect(cursorCheckbox).toBeChecked();
  await cursorCheckbox.uncheck();
  await expect(cursorCheckbox).not.toBeChecked();
  expect(await sideways(page)).toEqual([]);
  expect(await calls(page)).toEqual([['agent-studio3d-write', true], ['agent', 'cursor', true], ['agent-studio3d-write', false]]);
});

test('Codex not installed: Install in the head, then Set up appears', async ({ page }) => {
  await open(page);
  await row(page, 'Codex').click();
  const main = detail(page);
  await expect(main.locator('.store-by')).toHaveText('Your own AI · by OpenAI · this PC only');
  await expect(main.getByRole('tab')).toHaveText(['Details']);
  await expect(main.getByRole('tabpanel')).toContainText('Once installed, open Codex and ask things like these.');
  await expect(facts(page).locator('div').filter({ hasText: 'Installed' })).toContainText('No');
  await expect(facts(page)).not.toContainText('Connected'); // not a question until it is installed
  await main.getByRole('button', { name: 'Install', exact: true }).click();
  await expect(main.getByRole('tab')).toHaveText(['Details', 'Set up']);
  await expect(main.locator('.store-actions')).toContainText('Not connected');
  expect(await calls(page)).toEqual([['agent', 'codex', true]]);
});

test('Antigravity not installed: Install in the head, then Set up shows mcp_config.json', async ({ page }, testInfo) => {
  await open(page);
  await row(page, 'Antigravity').click();
  const main = detail(page);
  await expect(main.locator('.store-by')).toHaveText('Your own AI · by Google · this PC only');
  await expect(main.getByRole('tab')).toHaveText(['Details']);
  await expect(main.getByRole('tabpanel')).toContainText('Once installed, open Antigravity and ask things like these.');
  await expect(facts(page).locator('div').filter({ hasText: 'Installed' })).toContainText('No');
  await main.getByRole('button', { name: 'Install', exact: true }).click();
  await expect(main.getByRole('tab')).toHaveText(['Details', 'Set up']);
  await expect(main.locator('.store-actions')).toContainText('Not connected');
  await main.getByRole('tab', { name: 'Set up' }).click();
  await main.getByText('Connect it by hand instead').click();
  await expect(main.getByRole('tabpanel')).toContainText('Add this to ~/.gemini/config/mcp_config.json.');
  const raw = await main.locator('.agent-command code').textContent();
  expect(JSON.parse(raw)).toEqual({
    mcpServers: {
      'anythingo-studio': {
        command: 'node',
        args: ['C:/Program Files/AnythingO Studio/agent/server.mjs', '--client', 'antigravity'],
      },
    },
  });
  expect(await sideways(page)).toEqual([]);
  await settled(page);
  await page.screenshot({ path: testInfo.outputPath('antigravity-dark.png') });
  expect(await calls(page)).toEqual([['agent', 'antigravity', true]]);
});

test('Cursor installs, connects, and shows ~/.cursor/mcp.json snippet', async ({ page }) => {
  await open(page);
  await row(page, 'Cursor').click();
  const main = detail(page);
  await expect(main.locator('.store-by')).toHaveText('Your own AI · by Cursor · this PC only');
  await main.getByRole('button', { name: 'Install', exact: true }).click();
  await main.getByRole('tab', { name: 'Set up' }).click();
  await main.getByText('Connect it by hand instead').click();
  await expect(main.getByRole('tabpanel')).toContainText('Add this to ~/.cursor/mcp.json.');
  const raw = await main.locator('.agent-command code').textContent();
  expect(JSON.parse(raw)).toEqual({
    mcpServers: {
      'anythingo-studio': {
        command: 'node',
        args: ['C:/Program Files/AnythingO Studio/agent/server.mjs', '--client', 'cursor'],
      },
    },
  });
  await main.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(main.locator('.store-actions')).toContainText('Connected');
  await expect(main.getByRole('tabpanel')).toContainText('Restart Cursor or reload MCP tools to use it.');
  expect(await sideways(page)).toEqual([]);
  expect(await calls(page)).toEqual([['agent', 'cursor', true], ['connect', 'cursor']]);
});

test('VS Code matches copilot search and emits "servers" with "type": "stdio"', async ({ page }) => {
  await open(page);
  const search = page.getByRole('searchbox', { name: 'Search plugins' });
  await search.fill('copilot');
  await expect(row(page, 'VS Code')).toBeVisible();
  await expect(row(page, 'Claude Code')).toHaveCount(0);
  await row(page, 'VS Code').click();
  const main = detail(page);
  await expect(main.locator('.store-by')).toHaveText('Your own AI · by Microsoft · this PC only');
  await main.getByRole('button', { name: 'Install', exact: true }).click();
  await main.getByRole('tab', { name: 'Set up' }).click();
  await main.getByText('Connect it by hand instead').click();
  await expect(main.getByRole('tabpanel')).toContainText('Add this to VS Code User mcp.json.');
  const raw = await main.locator('.agent-command code').textContent();
  expect(JSON.parse(raw)).toEqual({
    servers: {
      'anythingo-studio': {
        type: 'stdio',
        command: 'node',
        args: ['C:/Program Files/AnythingO Studio/agent/server.mjs', '--client', 'vscode'],
      },
    },
  });
  expect(await sideways(page)).toEqual([]);
  expect(await calls(page)).toEqual([['agent', 'vscode', true]]);
});

test('Other MCP client (custom) shows both JSON and stdio command visibly with no Connect button', async ({ page }, testInfo) => {
  await open(page);
  const search = page.getByRole('searchbox', { name: 'Search plugins' });
  await search.fill('cline');
  await expect(row(page, 'Other MCP client')).toBeVisible();
  await expect(row(page, 'Cursor')).toHaveCount(0);
  await search.fill('');
  await row(page, 'Other MCP client').click();
  const main = detail(page);
  await expect(main.locator('.store-by')).toHaveText('Your own AI · by Any MCP-compatible AI · this PC only');
  await main.getByRole('button', { name: 'Install', exact: true }).click();
  await expect(main.getByRole('tab')).toHaveText(['Details', 'Set up']);
  await expect(main.locator('.store-actions')).toContainText('Connected');
  await main.getByRole('tab', { name: 'Set up' }).click();
  await expect(main.getByRole('tabpanel')).toContainText('✓ Studio is ready for your MCP client. Paste the JSON or stdio command below into your AI tool.');
  await expect(main.getByRole('button', { name: 'Connect', exact: true })).toHaveCount(0);
  await expect(main.locator('details.agent-by-hand')).toHaveCount(0);
  const snippets = main.locator('.agent-command code');
  await expect(snippets).toHaveCount(2);
  expect(JSON.parse(await snippets.nth(0).textContent())).toEqual({
    mcpServers: {
      'anythingo-studio': {
        command: 'node',
        args: ['C:/Program Files/AnythingO Studio/agent/server.mjs', '--client', 'custom'],
      },
    },
  });
  await expect(snippets.nth(1)).toHaveText('node "C:/Program Files/AnythingO Studio/agent/server.mjs" --client custom');
  await expect(main.locator('.agent-command').getByRole('button', { name: 'Copy', exact: true })).toHaveCount(2);
  expect(await sideways(page)).toEqual([]);
  await settled(page);
  await page.screenshot({ path: testInfo.outputPath('custom-mcp-dark.png') });
  expect(await calls(page)).toEqual([['agent', 'custom', true]]);
});

test('Plugins search matches all 9 MCP clients by keyword', async ({ page }) => {
  await open(page);
  const search = page.getByRole('searchbox', { name: 'Search plugins' });
  await search.fill('mcp');
  for (const name of ['Claude Code', 'Codex', 'Antigravity', 'Claude Desktop', 'Cursor', 'Windsurf', 'VS Code', 'Gemini CLI', 'Other MCP client']) {
    await expect(row(page, name)).toBeVisible();
  }
  await search.fill('windsurf');
  await expect(row(page, 'Windsurf')).toBeVisible();
  await expect(row(page, 'Cursor')).toHaveCount(0);
  await search.fill('gemini');
  await expect(row(page, 'Antigravity')).toBeVisible();
  await expect(row(page, 'Gemini CLI')).toBeVisible();
});

test('YouTube signed out: Sign in in the head, no post queue, and what it costs', async ({ page }, testInfo) => {
  await open(page);
  await row(page, 'YouTube').click();
  const main = detail(page);
  await expect(main.getByRole('heading', { level: 2, name: 'YouTube' })).toBeVisible();
  await expect(main.locator('.store-head svg.job-art')).toBeVisible();
  await expect(main.locator('.store-by')).toHaveText('Account · posts Shorts · your own channel');
  await expect(main.locator('.store-actions')).toContainText('Not connected');
  await expect(main.getByRole('tab')).toHaveText(['Details', 'Set up']);
  await expect(main.getByRole('tabpanel')).toContainText('Free. It uses your own Google Cloud project');
  await expect(facts(page)).toContainText('Not signed in');
  await main.getByRole('tab', { name: 'Set up' }).click();
  await expect(main.getByRole('tabpanel').locator('.youtube-setup li')).toHaveCount(5);
  await settled(page);
  await page.screenshot({ path: testInfo.outputPath('youtube-signed-out-dark.png') });
  await main.locator('.store-actions').getByRole('button', { name: 'Sign in with YouTube' }).click();
  // once signed in, the page moves to the post queue
  await expect(main.getByRole('tab', { name: 'Post queue' })).toHaveAttribute('aria-selected', 'true');
  await expect(main.locator('.store-actions')).toContainText('Connected');
  await expect(main.locator('.store-actions').getByRole('button', { name: /Sign in/ })).toHaveCount(0);
  await expect(facts(page)).toContainText('Rain Studio');
  expect(await calls(page)).toEqual([['youtube-sign-in']]);
});

test('YouTube signed in opens on the post queue, Shorts can be moved, in the light theme on a small laptop', async ({ page }, testInfo) => {
  await open(page, '?plugins&tools&youtube&light', { width: 1024, height: 600 });
  await row(page, 'YouTube').click();
  const main = detail(page);
  await expect(main.getByRole('tab')).toHaveText(['Post queue', 'Details', 'Set up']);
  await expect(main.getByRole('tab', { name: 'Post queue' })).toHaveAttribute('aria-selected', 'true');
  await expect(main.locator('.youtube-item')).toHaveCount(2);
  await expect(facts(page)).toContainText('1600 of 10,000');
  await expect(facts(page).locator('div').filter({ hasText: 'Waiting to post' })).toContainText('2');
  await expect(main.getByRole('button', { name: 'Post Rain on the window earlier' })).toBeDisabled(); // already first
  await main.getByRole('button', { name: 'Post Rain on the window later' }).click();
  await expect(main.locator('.youtube-item strong').first()).toContainText('A very long title');
  await main.getByRole('tab', { name: 'Set up' }).click();
  await expect(main.getByRole('tabpanel')).toContainText('Rain Studio · me@example.com');
  await expect(main.getByRole('button', { name: 'Sign in again' })).toBeVisible();
  await main.getByRole('tab', { name: 'Post queue' }).click();
  await settled(page);
  expect(await sideways(page)).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath('youtube-queue-light.png') });
  expect(await calls(page)).toEqual([['youtube', 'move', 'a']]);
});

test('YouTube signed in but the channel cannot be read says why, on the first tab', async ({ page }) => {
  await open(page, '?plugins&tools&ytproblem');
  await row(page, 'YouTube').click();
  const main = detail(page);
  await expect(main.getByRole('tab', { name: 'Details' })).toHaveAttribute('aria-selected', 'true');
  await expect(main.getByRole('alert')).toHaveText('YouTube did not send your channel. Press Sign in again.');
  await expect(main.locator('.store-actions').getByRole('button', { name: 'Sign in again' })).toBeEnabled();
});

test('with no encrypted storage, YouTube says why Sign in is off', async ({ page }) => {
  await open(page, '?plugins&tools&nosafe');
  await row(page, 'YouTube').click();
  const main = detail(page);
  await expect(main.locator('.store-actions').getByRole('button', { name: 'Sign in with YouTube' })).toBeDisabled();
  await expect(main.getByText("Encrypted storage is unavailable on this PC, so the sign-in can't be kept safely.").first()).toBeVisible();
});

test('the tabs work with the arrow keys and Escape takes the keyboard back to the row', async ({ page }) => {
  await open(page);
  await row(page, 'ComfyUI').focus();
  await page.keyboard.press('Enter');
  const main = detail(page);
  await expect(main).toBeFocused();
  await main.getByRole('tab', { name: 'Details' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(main.getByRole('tab', { name: 'Set up' })).toBeFocused();
  await expect(main.getByRole('tab', { name: 'Set up' })).toHaveAttribute('aria-selected', 'true');
  await expect(main.getByRole('tabpanel')).toContainText('Address:');
  await page.keyboard.press('ArrowLeft');
  await expect(main.getByRole('tab', { name: 'Details' })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Escape');
  await expect(main).toHaveCount(0);
  await expect(row(page, 'ComfyUI')).toBeFocused();
});

for (const theme of ['dark', 'light']) {
  test(`nothing scrolls sideways on these pages at 1024 by 600 (${theme})`, async ({ page }, testInfo) => {
    await open(page, `?plugins&tools&youtube${theme === 'light' ? '&light' : ''}`, { width: 1024, height: 600 });
    for (const name of ['ComfyUI', 'My voice page', 'Claude Code', 'Codex', 'Antigravity', 'Claude Desktop', 'Cursor', 'Windsurf', 'VS Code', 'Gemini CLI', 'Other MCP client', 'YouTube']) {
      if (await detail(page).count()) { await page.keyboard.press('Escape'); await expect(detail(page)).toHaveCount(0); } // at this size the page covers the list
      await row(page, name).click();
      await expect(detail(page).getByRole('heading', { level: 2, name })).toBeVisible();
      for (const tab of await detail(page).getByRole('tab').all()) {
        await tab.click();
        await settled(page);
        expect(await sideways(page), `${name}, ${await tab.textContent()}`).toEqual([]);
        const head = await detail(page).locator('.store-actions').boundingBox();
        const box = await detail(page).boundingBox();
        expect(head.x + head.width, `${name}: the main button fits`).toBeLessThanOrEqual(box.x + box.width + 1);
      }
    }
    await page.keyboard.press('Escape');
    await row(page, 'Claude Code').click();
    await settled(page);
    await page.screenshot({ path: testInfo.outputPath(`agent-${theme}.png`) });
  });
}

// #239: a busy graphics card and a start that failed, each said in plain words, with the log one press away.
test('a second ComfyUI on the graphics card is said instead of starting, once', async ({ page }) => {
  await open(page, '?plugins&tools&toolbusy');
  await row(page, 'ComfyUI').click();
  const main = detail(page);
  await main.getByRole('button', { name: 'Start' }).click();
  await expect(main.getByRole('status')).toHaveText(/^Your graphics card is busy with another ComfyUI \(port 8189, process 4321, 11\.6 of 12 GB of graphics memory in use\)\. Let it finish first\./);
  await expect(main.getByRole('status')).toContainText('comfyui.db');
  await expect(main.getByRole('alert')).toHaveCount(0); // the same words are not said twice
  await expect(main.locator('.store-actions')).toContainText('Stopped');
});

test('a ComfyUI that stopped soon after Start says why from its log, and opens the log', async ({ page }) => {
  await open(page, '?plugins&tools&toolcrash');
  await row(page, 'ComfyUI').click();
  const main = detail(page);
  await expect(main.getByRole('alert')).toContainText('ComfyUI ran out of graphics memory while starting.');
  await main.getByRole('alert').getByRole('button', { name: 'Open the log' }).click();
  await main.getByRole('tab', { name: 'Details' }).click().catch(() => {});
  await expect(main.getByRole('button', { name: 'Open the log' }).first()).toBeVisible();
  expect((await calls(page)).filter((c) => c[0] === 'log')).toEqual([['log', 'comfy']]);
  expect(await sideways(page)).toEqual([]);
});
