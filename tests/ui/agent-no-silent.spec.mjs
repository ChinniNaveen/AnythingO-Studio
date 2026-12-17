import { test, expect } from '@playwright/test';
// #256: an agent's make_pictures through the Films tab never says "started" for nothing, and studio_status shows the run.
const errors = (page) => { const seen = []; page.on('pageerror', (e) => seen.push(e.message)); return seen; };
const ask = async (page, name, args = {}) => {
  const id = `${name}-${Math.random()}`;
  await page.evaluate(([id, name, args]) => window.agentSend({ id, name, args }), [id, name, args]);
  await expect.poll(() => page.evaluate((id) => !!window.agentReplies?.[id], id), { timeout: 5000 }).toBe(true);
  return page.evaluate((id) => window.agentReplies[id], id);
};

test('make_pictures with no ComfyUI set up or running is refused with the reason, and nothing starts', async ({ page }) => {
  const seen = errors(page);
  await page.goto('/tests/ui-fixtures/film-loading.html?large&agent');
  await expect(page.locator('.shot-tile').first()).toBeVisible();
  const reply = await ask(page, 'make-pictures');
  expect(reply.result).toBeUndefined();
  expect(reply.problem).toMatch(/^Not started\. ComfyUI is not running, and it is not set up in Studio/);
  expect(await page.evaluate(() => window.pictureRuns || [])).toEqual([]);
  const status = await ask(page, 'status');
  expect(status.result.running).toBeNull();
  expect(seen).toEqual([]);
});

test('make_pictures with ComfyUI set up but off starts it, says so, and status shows the pictures being made', async ({ page }) => {
  const seen = errors(page);
  await page.goto('/tests/ui-fixtures/film-loading.html?large&agent&comfyoff');
  await expect(page.locator('.shot-tile').first()).toBeVisible();
  const reply = await ask(page, 'make-pictures');
  expect(reply.result.started).toBe(true);
  expect(reply.result.characters).toEqual(['Sky']);
  expect(reply.result.comfyui).toMatch(/Studio is starting ComfyUI/);
  // Started before the answer (the run's own wait asks again; Studio's start does nothing for a program it already started).
  expect(await page.evaluate(() => window.comfyStarts?.[0])).toBe('c');
  const status = await ask(page, 'status');
  expect(status.result.running.what).toBe('character and place pictures');
  expect(status.result.running.since).toMatch(/^\d{4}-\d\d-\d\dT/);
  expect(status.result.making).not.toBe('');
  // One job at a time: a second ask is refused while it runs.
  expect((await ask(page, 'make-pictures')).problem).toMatch(/already making something/);
  expect(seen).toEqual([]);
});

test('make_pictures with ComfyUI running starts the pictures straight away', async ({ page }) => {
  await page.goto('/tests/ui-fixtures/film-loading.html?large&agent&comfyon');
  await expect(page.locator('.shot-tile').first()).toBeVisible();
  const reply = await ask(page, 'make-pictures');
  expect(reply.result.started).toBe(true);
  expect(reply.result.comfyui).toBeUndefined();
  await expect.poll(() => page.evaluate(() => window.pictureRuns?.length || 0)).toBe(1);
  expect(await page.evaluate(() => window.comfyStarts || [])).toEqual([]);
});
