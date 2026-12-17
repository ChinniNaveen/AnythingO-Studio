import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { keepOutputs, outputSource } from '../electron/project-outputs.mjs';

test('what a run made is saved in <project>/outputs/<workflow>, and files already in the project stay put', async () => {
  const root = await mkdtemp(join(tmpdir(), 'project-'));
  const elsewhere = await mkdtemp(join(tmpdir(), 'comfy-output-'));
  const outside = join(elsewhere, 'shot 1.png');
  await writeFile(outside, 'png bytes');
  await mkdir(join(root, '06-video'));
  const inside = join(root, '06-video', 'clip.mp4');
  await writeFile(inside, 'mp4');
  const server = createServer((req, res) => { res.setHeader('content-type', req.url.includes('nameless') ? 'image/webp' : 'image/png'); res.end(`web ${req.url}`); });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const result = await keepOutputs(root, 'Scene 5: pictures', [
      `${base}/view?filename=ComfyUI_0001.png&subfolder=&type=output`, `${base}/view?filename=ComfyUI_0001.png&subfolder=&type=output`,
      `${base}/nameless`, pathToFileURL(outside).href, outside, inside, 'data:image/png;base64,aGVsbG8=', 'just words', `${base}/missing.png`,
    ]);
    assert.equal(result.folder, join(root, 'outputs', 'Scene 5 pictures'));
    const names = (await readdir(result.folder)).sort();
    assert.deepEqual(names, ['ComfyUI_0001.png', 'nameless.webp', 'picture.png', 'shot 1 (2).png', 'shot 1.png', 'missing.png'].sort());
    assert.equal(await readFile(join(result.folder, 'shot 1.png'), 'utf8'), 'png bytes');
    assert.equal(await readFile(join(result.folder, 'picture.png'), 'utf8'), 'hello');
    assert.equal(result.kept.find((k) => k.src === inside).already, true);
    assert.equal(result.skipped.length, 1); // 'just words'
    assert.deepEqual((await readdir(join(root, '06-video'))), ['clip.mp4']);
    assert.deepEqual(await readdir(elsewhere), ['shot 1.png']); // the original is not moved
  } finally { server.close(); }
});

test('nothing is saved without a project folder, and only pictures, clips and sounds are copied from disk', async () => {
  await assert.rejects(keepOutputs('', 'x', ['data:image/png;base64,aGVsbG8=']), /Open or save a project first/);
  assert.equal(outputSource('C:\\Users\\navee\\notes.txt'), null);
  assert.equal(outputSource('D:\\Film\\06-video\\a.mp4').kind, 'file');
  assert.equal(outputSource('http://127.0.0.1:8188/view?filename=a%20b.png&type=output').name, 'a b.png');
});

test('a picture picked from anywhere as an input is not copied; only files the run made are', async () => {
  const { utimes } = await import('node:fs/promises');
  const root = await mkdtemp(join(tmpdir(), 'project-'));
  const elsewhere = await mkdtemp(join(tmpdir(), 'pictures-'));
  const picked = join(elsewhere, 'reference.png'); const made = join(elsewhere, 'shot.png');
  await writeFile(picked, 'old'); await writeFile(made, 'new');
  const past = new Date(Date.now() - 60_000); await utimes(picked, past, past);
  const result = await keepOutputs(root, 'Stills', [picked, made, 'http://127.0.0.1:8188/view?filename=ref.png&type=input'], { since: Date.now() - 5000 });
  assert.deepEqual(await readdir(result.folder), ['shot.png']);
  assert.equal(result.skipped.filter((s) => s.input).length, 2);
});
