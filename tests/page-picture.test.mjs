// #281 part 2: "Pictures by" on Image & Video. This PC or an online picture model, with the price from the signed list,
// greyed with the one fix without a key; and the main-process side that sends one picture to fal and keeps it.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { PAGE_PICTURE_MAKERS, PICTURE_MAKERS, pagePicturePick, pagePictureRows } from '../src/shot-model.mjs';
import { comfyName, finalRedo, versionLabel, viewUrl } from '../src/picture-edit.mjs';
import { importPicture, makePagePicture, ONLINE_PICTURE_MODELS } from '../electron/page-picture.mjs';
import { inFolder, makePageVideo, readPicture } from '../electron/page-video.mjs';
import { FAL_MODELS, heldUsd } from '../electron/fal-jobs.mjs';

const { saveCopy } = createRequire(import.meta.url)('../electron/picture-edit.cjs');
const ok = (bytes) => ({ ok: true, headers: new Map(), arrayBuffer: async () => bytes });
const temp = () => mkdtemp(join(tmpdir(), 'page-picture-'));

test('Pictures by lists this PC first, then each online model with its price per picture and its date', () => {
  const rows = pagePictureRows('qwen', { falKey: true });
  assert.deepEqual(rows.map((r) => r.id), ['qwen', 'fal-nano-banana-21', 'fal-nano-banana-pro']);
  assert.equal(rows[0].cost, 'Free');
  assert.match(rows[0].model, /Qwen-Image 2\.1 on this PC, for personal use only/);
  for (const r of rows.slice(1)) assert.match(r.cost, /^about \$[\d.]+ a picture \(price checked /);
  assert.ok(rows.every((r) => r.ready && r.goal));
  assert.deepEqual(rows.map((r) => r.on), [true, false, false]);
  assert.deepEqual(ONLINE_PICTURE_MODELS, PAGE_PICTURE_MAKERS.filter((id) => !PICTURE_MAKERS[id].local));
  assert.ok(ONLINE_PICTURE_MODELS.every((id) => FAL_MODELS[id]?.kind === 'image'));
});

test('without a fal key the online models stay listed, greyed, with the reason and Add a fal key; nothing goes online', () => {
  const [, a, b] = pagePictureRows('fal-nano-banana-21');
  for (const r of [a, b]) { assert.equal(r.ready, false); assert.equal(r.fix, 'fal'); assert.match(r.reason, /Needs your fal key\. You pay fal for each picture/); }
  assert.equal(pagePicturePick('fal-nano-banana-21', { falKey: false }), 'qwen');
  assert.equal(pagePicturePick('fal-nano-banana-pro', { falKey: true }), 'fal-nano-banana-pro');
  assert.equal(pagePicturePick('openai-image', { falKey: true }), 'qwen');
  assert.equal(pagePicturePick(undefined), 'qwen');
});

test('a picture made online shows from its file, is labelled online, has no Final redo, and goes to ComfyUI only when changed there', async () => {
  const online = { file: 'C:\\Users\\a\\Pictures\\AnythingO Studio\\online\\p.png', url: 'file:///C:/Users/a/Pictures/AnythingO%20Studio/online/p.png' };
  assert.equal(viewUrl(online), online.url);
  assert.equal(viewUrl({ file: 'x.png', url: 'http://evil.example/x.png' }), '');
  assert.match(viewUrl({ filename: 'a.png' }), /^http:\/\/127\.0\.0\.1:8188\/view\?filename=a\.png/);
  const versions = [{ id: 1, parent: null, prompt: 'a cat', seed: 0, quality: '', maker: 'fal-nano-banana-21', picture: online }];
  assert.equal(finalRedo(versions, 1, 'final'), null);
  assert.equal(versionLabel(versions[0]), 'Online: a cat');
  const sent = [];
  const desktop = { pictureEditUpload: async (file) => { sent.push(file); return { filename: 'p-abc.png', subfolder: 'flows-instant', type: 'input' }; } };
  assert.equal(await comfyName(desktop, online), 'flows-instant/p-abc.png');
  assert.deepEqual(sent, [online.file]);
  assert.equal(await comfyName(desktop, { filename: 'b.png', subfolder: 'flows', type: 'output' }), 'flows/b.png [output]');
  assert.equal(sent.length, 1);
});

test('a new picture from words: one request to the text model, the price shown held, saved in the online folder', async () => {
  const folder = await temp();
  const calls = [];
  const falRun = async (path, input, usd) => { calls.push({ path, input, usd }); return 'https://v.fal.media/p.png'; };
  const { file } = await makePagePicture({ model: 'fal-nano-banana-21', prompt: ' A teapot. ' }, { folder, falRun, fetcher: async () => ok(Buffer.from('png bytes')), headers: async () => ({}) });
  assert.deepEqual(calls, [{ path: FAL_MODELS['fal-nano-banana-21'].text, usd: heldUsd('fal-nano-banana-21'),
    input: { prompt: 'A teapot.', resolution: '1K', num_images: 1, output_format: 'png', aspect_ratio: '1:1' } }]);
  assert.ok(inFolder(file, folder));
  assert.equal(String(await readFile(file)), 'png bytes');
});

test('a change sends the picture shown to the edit model: a ComfyUI picture, or a file in the online folder only', async () => {
  const folder = await temp();
  const calls = [];
  const falRun = async (path, input, usd) => { calls.push({ path, image: input.image_urls?.[0]?.slice(0, 22), usd, aspect: input.aspect_ratio }); return 'https://v.fal.media/p.png'; };
  const fetcher = async (url) => ok(Buffer.from(String(url).startsWith('http://127.0.0.1') ? 'comfy png' : 'result'));
  await makePagePicture({ model: 'fal-nano-banana-pro', prompt: 'make it night', picture: { filename: 'street.png', type: 'output' } }, { folder, falRun, fetcher, headers: async () => ({}) });
  const mine = join(folder, 'online-picture-1.png'); await writeFile(mine, 'png');
  await makePagePicture({ model: 'fal-nano-banana-pro', prompt: 'add rain', picture: { file: mine } }, { folder, falRun, fetcher, headers: async () => ({}) });
  assert.deepEqual(calls, [1, 2].map(() => ({ path: FAL_MODELS['fal-nano-banana-pro'].edit, image: 'data:image/png;base64,', usd: heldUsd('fal-nano-banana-pro'), aspect: undefined })));
  // Anything outside the online folder, an unknown model or no words: nothing is sent.
  const outside = join(await temp(), 'secret.png'); await writeFile(outside, 'png');
  const before = calls.length;
  for (const [job, words] of [[{ model: 'fal-nano-banana-pro', prompt: 'x', picture: { file: outside } }, /Choose a picture first/],
    [{ model: 'fal-nano-banana-pro', prompt: 'x', picture: { file: join(folder, '..', 'x.png') } }, /Choose a picture first/],
    [{ model: 'fal-nano-banana-pro', prompt: 'x', picture: { file: join(folder, 'notes.txt') } }, /Choose a picture first/],
    [{ model: 'fal-nano-banana-pro', prompt: 'x', picture: { file: join(folder, 'gone.png') } }, /no longer there/],
    [{ model: 'fal-wan3', prompt: 'x' }, /Choose an online picture model/],
    [{ model: 'fal-nano-banana-21', prompt: '  ' }, /Type what should change/]]) {
    await assert.rejects(makePagePicture(job, { folder, falRun, fetcher, headers: async () => ({}) }), words, JSON.stringify(job));
  }
  assert.equal(calls.length, before);
});

test('when fal has charged but the picture cannot be saved, the message gives fal\'s address so it is not paid twice', async () => {
  const folder = await temp();
  const falRun = async () => 'https://v.fal.media/p.png';
  await assert.rejects(makePagePicture({ model: 'fal-nano-banana-21', prompt: 'x' }, { folder, falRun, fetcher: async () => ({ ok: false }), headers: async () => ({}) }), /fal made the picture.*https:\/\/v\.fal\.media\/p\.png/);
  await assert.rejects(makePagePicture({ model: 'fal-nano-banana-21', prompt: 'x' }, { folder, falRun: async () => 'http://v.fal.media/p.png', fetcher: async () => ok(Buffer.from('x')), headers: async () => ({}) }), /fal made the picture/);
});

test('a chosen picture is copied into the online folder to be changed online; other types and big pictures are refused', async () => {
  const folder = join(await temp(), 'online');
  const src = join(await temp(), 'Holiday photo.JPEG'); await writeFile(src, 'jpg');
  const { file } = await importPicture(src, { folder });
  assert.ok(inFolder(file, folder));
  assert.match(file, /chosen-.*\.jpg$/);
  assert.equal(String(await readFile(file)), 'jpg');
  const read = await readPicture({ file }, { folder });
  assert.equal(read.kind, 'image/jpeg');
  await assert.rejects(importPicture(join(folder, 'x.exe'), { folder }), /PNG, JPG or WEBP/);
  await assert.rejects(importPicture(join(folder, 'missing.png'), { folder }), /not found/);
  const big = join(await temp(), 'big.png'); await writeFile(big, Buffer.alloc(10 * 2 ** 20 + 1));
  await assert.rejects(importPicture(big, { folder }), /over 10 MB/);
});

test('Save picture and Use for the shot copy an online picture from the online folder only; the video online starts on it', async () => {
  const folder = await temp(); await mkdir(folder, { recursive: true });
  const mine = join(folder, 'online-picture-2.png'); await writeFile(mine, 'made online');
  const target = join(await temp(), 'kept.png');
  assert.equal(await saveCopy(pathToFileURL(mine).href, target, fetch, { onlineFolder: folder }), target);
  assert.equal(String(await readFile(target)), 'made online');
  const outside = join(await temp(), 'other.png'); await writeFile(outside, 'x');
  await assert.rejects(saveCopy(pathToFileURL(outside).href, join(await temp(), 'k.png'), fetch, { onlineFolder: folder }), /Only pictures made here/);
  await assert.rejects(saveCopy(pathToFileURL(mine).href, join(await temp(), 'k.png')), /Only pictures made here/);
  const sent = [];
  const falRun = async (path, input) => { sent.push(input.start_image_url.slice(0, 22)); return 'https://v.fal.media/c.mp4'; };
  await makePageVideo({ picture: { file: mine }, prompt: 'she turns' }, { folder: await temp(), pictures: folder, falRun, fetcher: async () => ok(Buffer.from('mp4')), headers: async () => ({}) });
  assert.deepEqual(sent, ['data:image/png;base64,']);
  await assert.rejects(makePageVideo({ picture: { file: outside }, prompt: 'x' }, { folder: await temp(), pictures: folder, falRun, headers: async () => ({}) }), /Choose a picture first/);
});

test('a link inside the online folder that leads outside it is never read or copied', async (t) => {
  const { symlink } = await import('node:fs/promises');
  const folder = await temp();
  const outsideDir = await temp();
  const outside = join(outsideDir, 'secret.png'); await writeFile(outside, 'secret');
  let link = join(folder, 'online-picture-9.png');
  try {
    await symlink(outside, link);
  } catch {
    // On Windows without Admin/Developer Mode, file symlinks throw EPERM while directory junctions work unprivileged
    // and exercise the exact same realpath() containment check.
    const dirLink = join(folder, 'linked-outside');
    try { await symlink(outsideDir, dirLink, 'junction'); } catch { t.skip('this computer does not allow links'); return; }
    link = join(dirLink, 'secret.png');
  }
  await assert.rejects(readPicture({ file: link }, { folder }), /Choose a picture first/);
  await assert.rejects(saveCopy(pathToFileURL(link).href, join(await temp(), 'k.png'), fetch, { onlineFolder: folder }), /Only pictures made here/);
});
