import { expect, test } from '@playwright/test';

// Issue #81: actors follow their own timed paths; chat and the Actor path card edit the same keyframes.
test('chat sets an actor path, the Actor path card edits it, and the saved plan keeps it', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('anythingoflow-scene-plan', JSON.stringify({
      id: 'yard', title: 'Yard', characters: [{ name: 'Mira' }, { name: 'Ravi' }], shots: [{ id: 'walk', title: 'Walk', duration: 4 }],
    }));
    const listeners = new Set();
    let reply;
    window.studioCommand = (name, args = {}) => new Promise(resolve => {
      reply = resolve;
      for (const listener of listeners) listener({ id: 'request', name, args, client: 'chat' });
    });
    window.desktop = {
      onAgentCommand: callback => { listeners.add(callback); return () => listeners.delete(callback); },
      agentReply: (_, result) => reply(result),
      saveScenePlan: async json => { window.savedStudio = json; return 'yard.scene'; },
    };
  });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Workspaces' }).getByRole('button', { name: '3D Studio', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Allow agent viewing', exact: true })).toBeVisible();
  const call = (name, args = {}) => page.evaluate(params => window.studioCommand(...params), [name, args]);
  const context = await call('studio3d_context');
  expect(context.capabilities.commands).toContain('set_actor_path');
  const set = await call('studio3d_apply', { sceneId: context.sceneId, revision: context.revision, requestId: 'path', commands: [
    { op: 'set_actor_path', shotId: 'walk', actor: 'Ravi', keyframes: [{ time: 0, position: [-2, 0, 0] }, { time: 4, position: [2, 0, 1] }] },
  ] });
  expect(set.status).toBe('completed');
  expect((await call('studio3d_context')).shots[0].actorPaths).toEqual([{ actor: 'Ravi', keyframes: [{ time: 0, position: [-2, 0, 0] }, { time: 4, position: [2, 0, 1] }] }]);

  await page.locator('[data-section-button="shots"]').click();
  const card = page.locator('.ss-actor-path');
  await expect(card.getByRole('heading', { name: 'Actor path' })).toBeVisible();
  await card.getByLabel('Actor').selectOption({ label: 'Ravi' });
  await expect(card.getByLabel(/^Keyframe/)).toHaveCount(2);
  const second = card.getByLabel('Keyframe 2');
  await second.getByLabel('Z (m)').fill('3');
  await second.getByLabel('Z (m)').press('Enter');
  await card.getByLabel('Actor').selectOption({ label: 'Mira' });
  await expect(card.getByLabel(/^Keyframe/)).toHaveCount(0);
  await card.getByRole('button', { name: /Add keyframe at playhead/ }).click();
  await expect(card.getByLabel(/^Keyframe/)).toHaveCount(1);

  await page.getByRole('button', { name: 'Save plan', exact: true }).click();
  const saved = JSON.parse(await page.evaluate(() => window.savedStudio));
  expect(saved.shots[0].actorPaths).toEqual([{ actor: 0, keys: [[0, -0.67, 0]] }, { actor: 1, keys: [[0, -2, 0], [4, 2, 3]] }]);
  await page.locator('[data-section-button="characters"]').click();
  await page.getByRole('button', { name: 'Delete Mira', exact: true }).click();
  await page.getByRole('button', { name: 'Save plan', exact: true }).click();
  const after = JSON.parse(await page.evaluate(() => window.savedStudio));
  expect(after.shots[0].actorPaths).toEqual([{ actor: 0, keys: [[0, -2, 0], [4, 2, 3]] }]);
});
