import test from 'node:test';
import { trackedMkdtemp as mkdtemp, trackedMkdtempSync as mkdtempSync } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
const { createStudio } = createRequire(import.meta.url)('../electron/studio.cjs');

test('studio tools accept only addresses on this PC and are saved as tabs', async () => {
  const studio = createStudio(await mkdtemp(join(tmpdir(), 'studio-')));
  assert.deepEqual(studio.read(), { tools: [] });
  assert.throws(() => studio.save({ tools: [{ url: 'https://example.com' }] }), /on this PC/);
  assert.throws(() => studio.save({ tools: [{ url: 'file:///C:/x.html' }] }), /on this PC/);
  const both = { command: 'python', args: '"D:\\a b\\server.py"', autoStart: 1 };
  studio.save({ tools: [{ name: 'Storyboard', url: 'http://127.0.0.1:8765/board/', ...both }, { name: 'Progress', url: 'http://127.0.0.1:8765/board/studio.html', ...both }] });
  const { tools } = studio.read();
  assert.deepEqual(tools.map((t) => [t.id, t.name, t.autoStart]), [['tool-1', 'Storyboard', true], ['tool-2', 'Progress', true]]);
  assert.equal(studio.urlOf('tool-2'), 'http://127.0.0.1:8765/board/studio.html');
  await assert.rejects(() => studio.start('nope'), /not set up/);
});

test('a studio file from the one-tool version still loads', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-'));
  await writeFile(join(dir, 'studio.json'), JSON.stringify({ name: 'Image & Video', url: 'http://127.0.0.1:7860', command: '', args: '', autoStart: false }));
  assert.equal(createStudio(dir).read().tools[0].name, 'Image & Video');
});

test('a missing studio program says so on the tab', async () => {
  const { createStudio } = await import('../electron/studio.cjs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const studio = createStudio(mkdtempSync(join(tmpdir(), 'studio-')));
  studio.save({ tools: [{ name: 'ComfyUI', url: 'http://127.0.0.1:1/', command: join(tmpdir(), 'no-such-program-xyz'), args: '' }] });
  await studio.start(studio.read().tools[0].id);
  await new Promise((r) => setTimeout(r, 300));
  const [tool] = (await studio.status()).tools;
  assert.equal(tool.started, false);
  assert.match(tool.problem, /could not find the program/);
});

test('Flows works out how to start ComfyUI, a script or a .bat', async () => {
  const { detectTool, createStudio } = await import('../electron/studio.cjs');
  const { join, sep } = await import('node:path');
  // Build the fake paths with join so they match on Windows (backslashes) and Linux alike.
  const has = (...files) => ({ exists: (f) => files.map((x) => x.replace(/\//g, sep)).includes(f) });
  const P = join('/C', 'ComfyUI_windows_portable');
  const portable = detectTool(P, has('/C/ComfyUI_windows_portable/python_embeded/python.exe', '/C/ComfyUI_windows_portable/ComfyUI/main.py'));
  assert.equal(portable.url, 'http://127.0.0.1:8188/');
  assert.equal(portable.command, join(P, 'python_embeded', 'python.exe'));
  assert.match(portable.args, /ComfyUI.main\.py --windows-standalone-build --disable-auto-launch$/);
  const G = join('/C', 'ComfyUI');
  const git = detectTool(G, has('/C/ComfyUI/main.py', '/C/ComfyUI/comfy', '/C/ComfyUI/venv/Scripts/python.exe'));
  assert.equal(git.command, join(G, 'venv', 'Scripts', 'python.exe'));
  assert.throws(() => detectTool('/C/Photos', has()), /does not look like ComfyUI/);
  assert.deepEqual(detectTool('/D/My Film/tools/image_studio.py'), { name: 'Image Studio', url: '', command: 'python', args: '-I "/D/My Film/tools/image_studio.py"' });
  assert.equal(detectTool('/D/run.bat').args, '/c /D/run.bat');
  const { tmpdir } = await import('node:os');
  const studio = createStudio(mkdtempSync(join(tmpdir(), 'studio-')));
  assert.equal(studio.save({ tools: [{ name: 'A', url: '7860' }, { name: 'B', url: 'localhost:8765/x' }] }).tools.map((t) => t.url).join(' '), 'http://127.0.0.1:7860/ http://localhost:8765/x');
});

test('isStudioFrame only matches a saved tool opened in Flows\' own frame', () => {
  const { isStudioFrame } = createRequire(import.meta.url)('../electron/studio.cjs');
  const tools = [{ url: 'http://127.0.0.1:8188/' }];
  const req = { url: 'http://127.0.0.1:8188/', resourceType: 'subFrame', topLevelFrame: true };
  assert.equal(isStudioFrame(req, tools), true);
  assert.equal(isStudioFrame({ ...req, url: 'http://127.0.0.1:9999/' }, tools), false);
  assert.equal(isStudioFrame({ ...req, resourceType: 'xhr' }, tools), false);
  assert.equal(isStudioFrame({ ...req, topLevelFrame: false }, tools), false);
});

test('isLocalResult lets Flows show pictures and videos from tools on this PC only', () => {
  const { isLocalResult } = createRequire(import.meta.url)('../electron/studio.cjs');
  const req = { url: 'http://127.0.0.1:8188/view?filename=a.png', resourceType: 'image', fromFlowsPage: true };
  assert.equal(isLocalResult(req), true);
  assert.equal(isLocalResult({ ...req, resourceType: 'media' }), true);
  assert.equal(isLocalResult({ ...req, resourceType: 'xhr' }), false);
  assert.equal(isLocalResult({ ...req, fromFlowsPage: false }), false);
  assert.equal(isLocalResult({ ...req, url: 'http://example.com/a.png' }), false);
});

test('stopOne refuses a tool Flows did not start', async () => {
  
  const dir = await mkdtemp(join(tmpdir(), 'studio-stop-'));
  const studio = createStudio(dir);
  await assert.rejects(() => studio.stopOne('nope'), /not started by AnythingO Studio/);
});
