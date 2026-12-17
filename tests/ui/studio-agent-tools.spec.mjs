import { writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

test('3D renderer accepts scoped chat commands and updates and restores the viewport plan', async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    localStorage.setItem('anythingoflow-scene-plan', JSON.stringify({
      id: 'station', title: 'Platform', characters: [], shots: [{ id: 'wide', title: 'Wide', duration: 4 }],
    }));
    const listeners = new Set();
    let reply;
    window.studioCommand = (name, args = {}, client = 'chat') => new Promise(resolve => {
      reply = resolve;
      for (const listener of listeners) listener({ id: 'request', name, args, client });
    });
    window.desktop = {
      onAgentCommand: callback => { listeners.add(callback); return () => listeners.delete(callback); },
      agentReply: (_, result) => reply(result),
      saveScenePlan: async json => { window.savedStudio = json; return 'platform.scene'; },
    };
  });
  await page.goto('/');
  const tabs = page.getByRole('navigation', { name: 'Workspaces' });
  await tabs.getByRole('button', { name: '3D Studio', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Allow agent viewing', exact: true })).toBeVisible();
  const call = (name, args = {}, client = 'chat') => page.evaluate(params => window.studioCommand(...params), [name, args, client]);
  const context = await call('studio3d_context');
  expect(context).toMatchObject({ status: 'completed', sceneId: 'station', scene: 'Platform', playback: { shotId: 'wide' } });
  expect(await call('studio3d_context', {}, 'claude')).toMatchObject({ status: 'failed' });
  await page.getByRole('button', { name: 'Allow agent viewing', exact: true }).click();
  expect(await call('studio3d_context', {}, 'claude')).toMatchObject({ status: 'completed', capabilities: { commands: [] } });
  const commands = [
    { op: 'add_local_asset', assetId: 'slatted-bench.png', name: 'Bench from chat', position: [2, .2, -3] },
    { op: 'add_camera', name: 'Wide angle' },
  ];
  const args = { sceneId: context.sceneId, revision: context.revision, requestId: 'add', commands };
  expect(await call('studio3d_apply', args, 'claude')).toMatchObject({ status: 'failed' });
  const added = await call('studio3d_apply', args);
  expect(added.status).toBe('completed');
  expect(await call('studio3d_apply', args)).toEqual(added);
  await expect(page.getByRole('button', { name: /Bench from chat/ })).toHaveCount(1);
  const moved = await call('studio3d_apply', { sceneId: context.sceneId, revision: added.revision, requestId: 'move',
    commands: [{ op: 'move_object', id: added.results[0].id, position: [1, 0, 4] },
      { op: 'assign_camera', cameraId: added.results[1].id, shotId: 'wide' }] });
  expect(moved.status).toBe('completed');
  expect((await call('studio3d_context')).objects[0].position).toEqual([1, 0, 4]);
  await expect.poll(async () => (await call('studio3d_context')).capabilities.captureShotCamera).toBe(true);
  const frame = await call('studio3d_capture', { sceneId: context.sceneId }, 'claude');
  expect(frame).toMatchObject({ status: 'completed', frame: 0, shotId: 'wide' });
  const capture = testInfo.outputPath('shot-camera.jpg');
  await writeFile(capture, Buffer.from(frame.image, 'base64'));
  await testInfo.attach('Shot camera capture', { path: capture, contentType: 'image/jpeg' });
  expect(frame.image).toMatch(/^\/9j\//);
  await page.getByRole('button', { name: 'Undo agent change', exact: true }).click();
  expect((await call('studio3d_context')).objects[0].position).toEqual([2, .2, -3]);
  await page.getByRole('button', { name: 'Save plan', exact: true }).click();
  const saved = await page.evaluate(() => window.savedStudio);
  await page.locator('.scene-studio input[type=file][accept=".scene,.json"]').setInputFiles({
    name: 'platform.scene', mimeType: 'application/json', buffer: Buffer.from(saved),
  });
  await expect(page.locator('.ss-title')).toContainText('Saved');
  expect((await call('studio3d_context')).objects[0].position).toEqual([2, .2, -3]);
  expect(await call('studio3d_apply', { ...args, sceneId: 'other', requestId: 'wrong-scene' })).toMatchObject({ status: 'failed' });
  await tabs.getByRole('button', { name: 'Steps', exact: true }).click();
  expect(await call('studio3d_context', {}, 'claude')).toMatchObject({ status: 'failed' });
});
