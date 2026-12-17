import { test, expect } from '@playwright/test';
const flow = { name: 'Card test', nodes: [
  { id: 'start', type: 'step', position: { x: 0, y: 0 }, data: { title: 'Settings', stepType: 'start', description: '', details: [], files: [], execution: { variables: [{ name: 'topic', value: '' }, { name: 'project', value: 'D:\\Work' }] } } },
  { id: 'ask', type: 'step', position: { x: 300, y: 0 }, data: { title: 'Your card', stepType: 'screen', description: '', details: [], files: [], execution: { prompt: 'Hi', fields: [{ name: 'title', label: 'Name', type: 'text', value: '' }, { name: 'look', label: 'Look', type: 'choice', options: 'Warm, Cold', value: 'Warm' }, { name: 'action', label: 'What happens', type: 'long text', value: '' }] } } },
  { id: 'pic', type: 'step', position: { x: 600, y: 0 }, data: { title: 'Make it', stepType: 'image', description: '', details: [{ key: 'seed', value: '7' }], files: [] } },
  { id: 'end', type: 'step', position: { x: 900, y: 0 }, data: { title: 'End', stepType: 'end', description: '', details: [], files: [] } },
], edges: [{ id: 'e1', source: 'start', target: 'ask' }, { id: 'e2', source: 'ask', target: 'pic' }, { id: 'e3', source: 'pic', target: 'end' }] };
const open = async (page) => {
  await page.setViewportSize({ width: 1800, height: 1000 });
  await page.addInitScript((f) => { localStorage.setItem('anythingoflow-autosave', JSON.stringify(f)); localStorage.setItem('flows-welcome-seen', '1'); }, flow);
  await page.goto('/');
  await page.getByRole('button', { name: 'Steps', exact: true }).click();
};
const card = (page, id) => page.locator(`.react-flow__node[data-id="${id}"]`);

test('a card shows its questions, and details wait on Advanced', async ({ page }) => {
  await open(page);
  const ask = card(page, 'ask');
  await expect(ask.getByLabel('Name', { exact: true })).toBeVisible();
  await expect(ask.getByLabel('What happens')).toBeVisible();
  await expect(ask.getByRole('button', { name: 'Warm' })).toHaveClass(/on/);
  await expect(ask.getByText('Needed').first()).toBeVisible();
  const pic = card(page, 'pic');
  await expect(pic.getByLabel('Seed')).toBeHidden();
  await pic.getByRole('tab', { name: 'Advanced' }).click();
  await expect(pic.getByLabel('Seed')).toHaveValue('7');
});

test('typing on the card sticks, keeps its focus, and does not delete or move the step', async ({ page }) => {
  await open(page);
  const start = card(page, 'start');
  await expect(start.getByLabel('Project')).toBeHidden();
  const before = await start.evaluate((el) => el.style.transform);
  const topic = start.getByLabel('Topic');
  await topic.click();
  await page.keyboard.type('D:\\robots');
  await page.keyboard.press('Backspace');
  await expect(topic).toHaveValue('D:\\robot');
  await expect(topic).toBeFocused();
  expect(await start.evaluate((el) => el.style.transform)).toBe(before);
  await card(page, 'ask').getByRole('button', { name: 'Cold' }).click();
  await expect(card(page, 'ask').getByRole('button', { name: 'Cold' })).toHaveClass(/on/);
  await card(page, 'pic').getByLabel('Describe it').fill('A rainy roof');
  await card(page, 'ask').getByLabel('Name', { exact: true }).fill('Short');
  await card(page, 'ask').getByLabel('What happens').fill('He runs');
  await expect(card(page, 'ask').getByText('Needed')).toHaveCount(0);
});

test('Run from Steps does not ask again for a card that is filled in', async ({ page }) => {
  await open(page);
  await card(page, 'start').getByLabel('Topic').fill('robots');
  await card(page, 'ask').getByLabel('Name', { exact: true }).fill('Short');
  await card(page, 'ask').getByLabel('What happens').fill('He runs');
  await page.getByRole('button', { name: 'Run', exact: true }).first().click();
  await expect(card(page, 'end').locator('.status')).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('button', { name: /^(Continue|Submit)$/ })).toHaveCount(0);
});
