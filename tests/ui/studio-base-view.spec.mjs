import { expect, test } from '@playwright/test';

// Issue #87: the Base view moves props by dragging and blocks actor keyframes on the floor.
test('drag a prop and block an actor path in the Base view', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('anythingoflow-scene-plan', JSON.stringify({
      id: 'yard', title: 'Yard', characters: [{ name: 'Mira' }], shots: [{ id: 'walk', title: 'Walk', duration: 4 }],
      props: [{ id: 'crate', kind: 'box', name: 'Crate', x: 0, y: 0 }, { id: 'bin', kind: 'box', name: 'Bin', x: 3, y: 2 }],
    }));
    window.desktop = { saveScenePlan: async json => { window.savedStudio = json; return 'yard.scene'; } };
  });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: '3D Studio', exact: true }).click();
  await page.getByRole('button', { name: 'Base', exact: true }).click();
  const svg = page.getByLabel('Top-down placement grid');
  await expect(svg).toBeVisible();
  const crate = svg.locator('g', { has: page.locator('title', { hasText: /^Crate$/ }) }).locator('rect').last();
  const box = await crate.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 - 30, { steps: 6 });
  await page.mouse.up();
  await page.getByLabel('Block actor').selectOption({ label: 'Mira' });
  await expect(page.getByText(/Click the floor to put Mira there at 0 s/)).toBeVisible();
  const area = await svg.boundingBox();
  await page.mouse.click(area.x + area.width * 0.3, area.y + area.height * 0.7);
  await expect(svg.getByLabel(/Mira keyframe 1 at 0 s/)).toBeVisible();
  await page.getByRole('button', { name: 'Save plan', exact: true }).click();
  const saved = JSON.parse(await page.evaluate(() => window.savedStudio));
  const moved = saved.props.find(prop => prop.name === 'Crate');
  expect(moved.x).toBeGreaterThan(0.3);
  expect(moved.y).toBeGreaterThan(0.1);
  expect(saved.props.find(prop => prop.name === 'Bin')).toMatchObject({ x: 3, y: 2 });
  const [path] = saved.shots[0].actorPaths;
  expect(path.actor).toBe(0);
  expect(path.keys).toHaveLength(1);
  expect(path.keys[0][0]).toBe(0);
  expect(path.keys[0][1]).toBeLessThan(0);
  expect(path.keys[0][2]).toBeGreaterThan(0);
});

test('Base + 3D shows both views, and a typed position moves the prop exactly', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('anythingoflow-scene-plan', JSON.stringify({
      id: 'yard', title: 'Yard', characters: [{ name: 'Mira' }], shots: [{ id: 'walk', title: 'Walk', duration: 4 }],
      props: [{ id: 'crate', kind: 'box', name: 'Crate', x: 0, y: 0 }],
    }));
    window.desktop = { saveScenePlan: async json => { window.savedStudio = json; return 'yard.scene'; } };
  });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: '3D Studio', exact: true }).click();
  await page.getByRole('button', { name: 'Base + 3D', exact: true }).click();
  const split = page.getByLabel('Base and 3D side by side');
  await expect(split.getByLabel('Top-down placement grid')).toBeVisible();
  await expect(split.locator('canvas').first()).toBeVisible();
  await split.getByLabel('Prop to place').selectOption({ label: 'Crate' });
  const exact = split.getByLabel('Exact position');
  await exact.getByLabel('X (m)').fill('2.5');
  await exact.getByLabel('X (m)').press('Enter');
  await exact.getByLabel('Z (m)').fill('-1.5');
  await exact.getByLabel('Z (m)').press('Enter');
  await page.getByRole('button', { name: 'Save plan', exact: true }).click();
  const saved = JSON.parse(await page.evaluate(() => window.savedStudio));
  expect(saved.props[0]).toMatchObject({ x: 2.5, y: 1.5 });
});
