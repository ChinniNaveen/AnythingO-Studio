import { test, expect } from '@playwright/test';

// The top bar's brain button, beside Templates, opens the Studio brain, with the open film's brain beside it (#115).
const board = { name: 'Sky Film', root: 'D:/test-film', shots: [], scenes: [], cast: [], sets: [], problems: [], counts: {}, steps: {}, look: {}, bible: { characters: {}, locations: {} },
  brain: { version: 1, facts: [], rules: [{ id: 'r1', text: 'Sky has exactly two arms.', area: 'pictures', about: 'Sky', source: 'You', date: '2026-11-14', paused: false, seeded: false, used: 3 }], verdicts: [], decisions: [] } };

test('the brain button beside Templates opens the Studio brain, with the open film\'s brain', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript((board) => {
    let open = false;
    window.desktop = {
      filmBoardChoose: async () => board.root,
      filmBoardRead: async () => { open = true; return board; },
      filmBoardActive: async () => (open ? board.root : ''),
      movieStatus: async () => ({ editorReady: true }),
      brainRead: async () => ({ root: open ? board.root : '', filmName: board.name, studio: { version: 1, facts: [], rules: [], verdicts: [], decisions: [] }, film: open ? board.brain : null, problem: '' }),
      brainChange: async () => ({ scope: 'film', brain: board.brain }),
    };
  }, board);
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Films', exact: true }).click();
  await page.getByRole('button', { name: 'Open a film', exact: true }).click();
  await expect(page.getByText('Sky Film', { exact: true }).first()).toBeVisible();
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: 'Steps', exact: true }).click();
  const templates = page.getByRole('button', { name: 'Templates', exact: true });
  const brain = page.getByRole('button', { name: 'Studio brain', exact: true });
  const [t, b] = [await templates.boundingBox(), await brain.boundingBox()];
  expect(Math.abs(t.y - b.y)).toBeLessThan(2); expect(b.x - (t.x + t.width)).toBeLessThan(16);
  await page.screenshot({ path: `${process.env.TEMP || '/tmp'}/brain-shortcut-bar.png`, clip: { x: 0, y: 0, width: 400, height: 60 }, scale: 'device' });
  await brain.click();
  await expect(page.getByRole('dialog', { name: 'Studio brain' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Studio brain' })).toBeVisible();
  await page.getByRole('tab', { name: /This film: Sky Film/ }).click();
  await expect(page.getByRole('region', { name: 'Rules' })).toContainText('helped 3 times');
  await page.screenshot({ path: `${process.env.TEMP || '/tmp'}/brain-shortcut-page.png` });
});
