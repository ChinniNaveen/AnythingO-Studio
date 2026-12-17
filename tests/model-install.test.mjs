import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { comfyRootFromTools, downloadFile, findModel, installPack, offlineFolders, packStatus, parseComfyExtraPaths, readRecord, removePack } from '../electron/model-install.mjs';
import { MODEL_PACKS, sizeText } from '../src/model-catalog.mjs';

const BODY = Buffer.from('0123456789'.repeat(1000));
const serve = (options = {}) => new Promise((resolve) => {
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(req.headers.range || '');
    if (options.status) { res.writeHead(options.status); res.end(); return; }
    const range = /bytes=(\d+)-/.exec(req.headers.range || '');
    if (range && !options.noResume) { res.writeHead(206); res.end(BODY.subarray(Number(range[1]))); return; }
    res.writeHead(200); res.end(BODY);
  }).listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}/f`, requests, close: () => server.close() }));
});
const temp = () => mkdtemp(join(tmpdir(), 'models-'));

test('a file downloads whole and takes its name only at the end', async () => {
  const s = await serve(); const dir = await temp(); const target = join(dir, 'm.safetensors'); const seen = [];
  await downloadFile({ url: s.url, file: 'm.safetensors', bytes: BODY.length }, target, { onBytes: (b) => seen.push(b) });
  s.close();
  assert.deepEqual(await readFile(target), BODY);
  assert.equal(seen.at(-1), BODY.length);
  await assert.rejects(stat(`${target}.part`));
});

test('a stopped download carries on from where it was', async () => {
  const s = await serve(); const dir = await temp(); const target = join(dir, 'm.gguf');
  await writeFile(`${target}.part`, BODY.subarray(0, 4000));
  await downloadFile({ url: s.url, file: 'm.gguf', bytes: BODY.length }, target);
  s.close();
  assert.equal(s.requests[0], 'bytes=4000-');
  assert.deepEqual(await readFile(target), BODY);
});

test('a site that ignores resume starts the file again rather than corrupting it', async () => {
  const s = await serve({ noResume: true }); const dir = await temp(); const target = join(dir, 'm.gguf');
  await writeFile(`${target}.part`, 'junk');
  await downloadFile({ url: s.url, file: 'm.gguf', bytes: BODY.length }, target);
  s.close();
  assert.deepEqual(await readFile(target), BODY);
});

test('a wrong size or a refusal never leaves a finished-looking file', async () => {
  const s = await serve(); const dir = await temp(); const target = join(dir, 'm.gguf');
  await assert.rejects(downloadFile({ url: s.url, file: 'm.gguf', bytes: 5 + BODY.length }, target), /wrong size/);
  await assert.rejects(stat(target));
  s.close();
  const refuse = await serve({ status: 403 });
  await assert.rejects(downloadFile({ url: refuse.url, file: 'n.gguf', bytes: 10 }, join(dir, 'n.gguf')), /refused/);
  refuse.close();
});

test('stopping keeps what came down', async () => {
  const s = await serve(); const dir = await temp(); const target = join(dir, 'm.gguf');
  const stop = new AbortController(); stop.abort();
  await assert.rejects(downloadFile({ url: s.url, file: 'm.gguf', bytes: BODY.length }, target, { signal: stop.signal }));
  await assert.rejects(stat(target));
  s.close();
});

test('it finds models in any folder ComfyUI uses, and only fetches what is missing', async () => {
  const s = await serve(); const a = await temp(); const b = await temp();
  await writeFile(join(b, 'have.gguf'), 'x');
  const pack = { id: 'p', files: [{ url: s.url, folder: 'unet', file: 'have.gguf', bytes: 1 }, { url: s.url, folder: 'vae', file: 'new.safetensors', bytes: BODY.length }] };
  const folders = { unet: [a], diffusion_models: [b], vae: [a] };
  assert.ok(await findModel(pack.files[0], folders), 'a gguf counts in either model folder');
  const before = (await packStatus(folders, [pack]))[0];
  assert.equal(before.installed, false);
  assert.equal(before.missingBytes, BODY.length);
  assert.equal((await packStatus(null, [pack]))[0].known, false);
  const events = [];
  await installPack('p', { folders, packs: [pack], emit: (e) => events.push(e), freeBytes: async () => 1e12 });
  s.close();
  assert.equal(s.requests.length, 1);
  assert.equal(events.at(-1).finished, true);
  assert.equal((await packStatus(folders, [pack]))[0].installed, true);
});

test('a model for the unet folder installs when ComfyUI only reports diffusion_models', async () => {
  const s = await serve(); const dir = await temp();
  const pack = { id: 'p', files: [{ url: s.url, folder: 'unet', file: 'w.gguf', bytes: BODY.length }] };
  await installPack('p', { folders: { diffusion_models: [dir] }, packs: [pack], freeBytes: async () => 1e12 });
  s.close();
  assert.deepEqual(await readFile(join(dir, 'w.gguf')), BODY);
});

test('it says so plainly when the drive is too full', async () => {
  const dir = await temp(); await mkdir(dir, { recursive: true });
  const pack = { id: 'p', files: [{ url: 'http://127.0.0.1:1/x', folder: 'vae', file: 'big.safetensors', bytes: 5e9 }] };
  await assert.rejects(installPack('p', { folders: { vae: [dir] }, packs: [pack], freeBytes: async () => 2e9 }), /needs 5 GB.*2 GB free/);
});

test('the list is complete and every model a film needs is on it', () => {
  const names = MODEL_PACKS.flatMap((p) => p.files.map((f) => f.file));
  for (const needed of ['qwen_image_2.1_int8_convrot.safetensors', 'qwen-image-edit-2511-Q4_K_M.gguf', 'Wan2.2-I2V-A14B-HighNoise-Q5_K_M.gguf', 'wan2.1_infiniteTalk_single_fp16.safetensors', 'wav2vec2-chinese-base_fp16.safetensors']) assert.ok(names.includes(needed), needed);
  for (const pack of MODEL_PACKS) for (const f of pack.files) { assert.match(f.url, /^https:\/\/huggingface\.co\//); assert.ok(f.bytes > 1e6); }
  assert.equal(sizeText(21105078080), '21.1 GB');
  assert.equal(sizeText(190115368), '190 MB');
});

// #224: a record of what Studio downloaded, and Remove that deletes exactly that.
const twoPacks = (url) => {
  const shared = { url, folder: 'vae', file: 'shared.safetensors', bytes: BODY.length };
  return [
    { id: 'a', name: 'Model A', files: [{ url, folder: 'unet', file: 'a.gguf', bytes: BODY.length }, shared] },
    { id: 'b', name: 'Model B', files: [{ url, folder: 'unet', file: 'b.gguf', bytes: BODY.length }, shared] },
  ];
};
const gone = async (file) => { try { await stat(file); return false; } catch { return true; } };

test('installing writes a record of the files Studio downloaded, not the ones already there', async () => {
  const s = await serve(); const dir = await temp(); const records = join(await temp(), 'models');
  const packs = twoPacks(s.url); const folders = { unet: [dir], vae: [dir] };
  await writeFile(join(dir, 'shared.safetensors'), BODY); // the person's own copy
  await installPack('a', { folders, packs, records, freeBytes: async () => 1e12 });
  s.close();
  const record = await readRecord(records, 'a');
  assert.deepEqual(record.files.map((f) => f.path), [join(dir, 'a.gguf')]);
  assert.equal(record.name, 'Model A');
});

test('Remove deletes only what Studio downloaded for that model', async () => {
  const s = await serve(); const dir = await temp(); const records = join(await temp(), 'models');
  const packs = twoPacks(s.url); const folders = { unet: [dir], vae: [dir] };
  await writeFile(join(dir, 'mine.safetensors'), 'keep me');
  await installPack('a', { folders, packs, records, freeBytes: async () => 1e12 });
  s.close();
  const status = (await packStatus(folders, packs, { records }))[0];
  assert.equal(status.canRemove, true);
  assert.equal(status.removeBytes, BODY.length * 2);
  const result = await removePack('a', { folders, packs, records });
  assert.equal(result.removed, 2);
  assert.equal(result.bytes, BODY.length * 2);
  assert.ok(await gone(join(dir, 'a.gguf')) && await gone(join(dir, 'shared.safetensors')));
  assert.equal(await readFile(join(dir, 'mine.safetensors'), 'utf8'), 'keep me');
  assert.equal(await readRecord(records, 'a'), null);
  assert.equal((await packStatus(folders, packs, { records }))[0].installed, false);
});

test('a file another installed model needs is kept and handed to that model', async () => {
  const s = await serve(); const dir = await temp(); const records = join(await temp(), 'models');
  const packs = twoPacks(s.url); const folders = { unet: [dir], vae: [dir] };
  await installPack('a', { folders, packs, records, freeBytes: async () => 1e12 });
  await installPack('b', { folders, packs, records, freeBytes: async () => 1e12 }); // finds shared already there
  s.close();
  assert.deepEqual((await readRecord(records, 'b')).files.map((f) => f.path), [join(dir, 'b.gguf')]);
  const result = await removePack('a', { folders, packs, records });
  assert.deepEqual(result.kept, [{ file: 'shared.safetensors', for: 'Model B' }]);
  assert.ok(await gone(join(dir, 'a.gguf')));
  assert.deepEqual(await readFile(join(dir, 'shared.safetensors')), BODY);
  assert.equal((await packStatus(folders, packs, { records }))[1].installed, true, 'Model B still works');
  await removePack('b', { folders, packs, records });
  assert.ok(await gone(join(dir, 'shared.safetensors')), 'the last model that needs it takes it away');
});

test('a model the person installed by hand has nothing to remove', async () => {
  const dir = await temp(); const records = join(await temp(), 'models');
  const packs = twoPacks('http://127.0.0.1:1/x'); const folders = { unet: [dir], vae: [dir] };
  await writeFile(join(dir, 'a.gguf'), BODY); await writeFile(join(dir, 'shared.safetensors'), BODY);
  const status = (await packStatus(folders, packs, { records }))[0];
  assert.equal(status.installed, true);
  assert.equal(status.canRemove, false);
  assert.equal((await removePack('a', { folders, packs, records })).removed, 0);
  assert.deepEqual(await readFile(join(dir, 'a.gguf')), BODY);
});

test('a record that points outside the model folders, into a subfolder, or at a file not on the list, deletes nothing and forgets nothing', async () => {
  const dir = await temp(); const elsewhere = await temp(); const records = join(await temp(), 'models');
  const packs = twoPacks('http://127.0.0.1:1/x'); const folders = { unet: [dir], vae: [dir], custom_nodes: [elsewhere] };
  await mkdir(join(dir, 'backup')); await writeFile(join(dir, 'backup', 'a.gguf'), 'private');
  await writeFile(join(elsewhere, 'a.gguf'), 'private'); await writeFile(join(dir, 'notes.txt'), 'private');
  await mkdir(records, { recursive: true });
  const listed = [join(elsewhere, 'a.gguf'), join(dir, 'notes.txt'), join(dir, 'backup', 'a.gguf'), join(dir, '..', 'a.gguf')];
  await writeFile(join(records, 'a.json'), JSON.stringify({ id: 'a', files: listed.map((path) => ({ path })) }));
  const result = await removePack('a', { folders, packs, records });
  assert.equal(result.removed, 0);
  assert.deepEqual(result.left.sort(), ['a.gguf', 'a.gguf', 'notes.txt']);
  for (const file of listed.slice(0, 3)) assert.equal(await readFile(file, 'utf8'), 'private');
  assert.deepEqual((await readRecord(records, 'a')).files.map((f) => f.path), listed.slice(0, 3), 'what was not removed is still on record; the file that is gone is dropped');
});

test('a recorded file whose folder ComfyUI no longer lists stays on disk and in the record', async () => {
  const s = await serve(); const dir = await temp(); const loras = await temp(); const records = join(await temp(), 'models');
  const packs = [{ id: 'a', name: 'Model A', files: [{ url: s.url, folder: 'unet', file: 'a.gguf', bytes: BODY.length }, { url: s.url, folder: 'loras', file: 'a-lora.safetensors', bytes: BODY.length }] }];
  await installPack('a', { folders: { unet: [dir], loras: [loras] }, packs, records, freeBytes: async () => 1e12 });
  s.close();
  const result = await removePack('a', { folders: { unet: [dir] }, packs, records });
  assert.equal(result.removed, 1);
  assert.deepEqual(result.left, ['a-lora.safetensors']);
  assert.deepEqual(await readFile(join(loras, 'a-lora.safetensors')), BODY);
  assert.deepEqual((await readRecord(records, 'a')).files.map((f) => f.path), [join(loras, 'a-lora.safetensors')]);
  const again = await removePack('a', { folders: { unet: [dir], loras: [loras] }, packs, records });
  assert.equal(again.removed, 1, 'once ComfyUI lists the folder again, Remove finishes the job');
  assert.equal(await readRecord(records, 'a'), null);
});

test('a file two models list under unet and diffusion_models is one file, and is kept', async () => {
  const s = await serve(); const dir = await temp(); const records = join(await temp(), 'models');
  const packs = [
    { id: 'a', name: 'Model A', files: [{ url: s.url, folder: 'unet', file: 'same.gguf', bytes: BODY.length }] },
    { id: 'b', name: 'Model B', files: [{ url: s.url, folder: 'diffusion_models', file: 'same.gguf', bytes: BODY.length }] },
  ];
  const folders = { unet: [dir], diffusion_models: [dir] };
  await installPack('a', { folders, packs, records, freeBytes: async () => 1e12 });
  s.close();
  const result = await removePack('a', { folders, packs, records }); // Model B is whole on this computer
  assert.deepEqual(result.kept, [{ file: 'same.gguf', for: 'Model B' }]);
  assert.deepEqual(await readFile(join(dir, 'same.gguf')), BODY);
});

test('a half-finished download is counted, and Remove clears it', async () => {
  const dir = await temp(); const records = join(await temp(), 'models');
  const packs = twoPacks('http://127.0.0.1:1/x'); const folders = { unet: [dir], vae: [dir] };
  await writeFile(join(dir, 'a.gguf.part'), BODY.subarray(0, 3000));
  const status = (await packStatus(folders, packs, { records }))[0];
  assert.equal(status.partBytes, 3000);
  assert.equal(status.canRemove, true);
  await removePack('a', { folders, packs, records });
  assert.ok(await gone(join(dir, 'a.gguf.part')));
});

test('Remove says so when ComfyUI is not running', async () => {
  await assert.rejects(removePack('a', { folders: null, records: '', packs: twoPacks('x') }), /ComfyUI is not running/);
});

test('parseComfyExtraPaths handles multiline blocks, comments, quoted base_path, and unet/clip aliases', async (t) => {
  const base = await temp();
  t.after(() => rm(base, { recursive: true, force: true }));
  const yaml = [
    '# top comment',
    'comfy_shared:',
    `  base_path: '${join(base, 'AI Models')}' # inline comment`,
    '  is_default: true',
    '  unet: | # multiline block',
    '    diffusion/one',
    '    "diffusion/two" # block comment',
    '  clip: text/encoders',
    '  vae: vae',
  ].join('\n');
  const parsed = parseComfyExtraPaths(yaml, base);
  assert.deepEqual(parsed.unet, [
    resolve(base, 'AI Models', 'diffusion/one'),
    resolve(base, 'AI Models', 'diffusion/two'),
  ]);
  assert.deepEqual(parsed.diffusion_models, parsed.unet);
  assert.deepEqual(parsed.clip, [resolve(base, 'AI Models', 'text/encoders')]);
  assert.deepEqual(parsed.text_encoders, parsed.clip);
  assert.deepEqual(parsed.vae, [resolve(base, 'AI Models', 'vae')]);
});

test('comfyRootFromTools extracts deduplicated existing ComfyUI roots from tool configs', async (t) => {
  const root = await temp();
  t.after(() => rm(root, { recursive: true, force: true }));
  const comfyDir = join(root, 'ComfyUI');
  const pythonDir = join(root, 'python_embeded');
  const tools = [
    { id: 'comfy', name: 'ComfyUI', url: 'http://127.0.0.1:8188', command: join(pythonDir, 'python.exe'), args: `-s "${join(comfyDir, 'main.py')}" --listen` },
    { id: 'comfy-dup', name: 'ComfyUI 2', url: 'http://localhost:8188', cwd: comfyDir },
    { id: 'other', name: 'Whisper', url: 'http://127.0.0.1:7860', command: 'C:\\other\\python.exe', args: 'app.py' },
  ];
  const roots = comfyRootFromTools(tools, (p) => p === comfyDir || p === join(comfyDir, 'main.py'));
  assert.deepEqual(roots, [resolve(comfyDir)]);
});

test('offlineFolders and packStatus detect installed packs via comfyRoots and extra_model_paths.yaml when ComfyUI is stopped', async (t) => {
  const root = await temp();
  t.after(() => rm(root, { recursive: true, force: true }));
  const comfyDir = join(root, 'ComfyUI');
  const externalDir = join(root, 'ExternalModels');
  const unetDir = join(externalDir, 'unet_models');
  const vaeDir = join(comfyDir, 'models', 'vae');
  await mkdir(unetDir, { recursive: true });
  await mkdir(vaeDir, { recursive: true });
  await writeFile(join(unetDir, 'model.gguf'), BODY);
  await writeFile(join(vaeDir, 'ae.safetensors'), BODY);
  const yamlFile = join(comfyDir, 'extra_model_paths.yaml');
  await writeFile(yamlFile, [
    'external:',
    `  base_path: "${externalDir.replace(/\\/g, '\\\\')}"`,
    '  diffusion_models: unet_models',
  ].join('\n'));

  const folders = await offlineFolders({ comfyRoots: [comfyDir], extraPathsFiles: [yamlFile] });
  assert.ok(folders.unet.includes(resolve(unetDir)));
  assert.ok(folders.vae.includes(resolve(vaeDir)));

  const pack = {
    id: 'demo',
    name: 'Demo',
    files: [
      { url: 'https://huggingface.co/a/b/resolve/main/model.gguf', folder: 'unet', file: 'model.gguf', bytes: BODY.length },
      { url: 'https://huggingface.co/a/b/resolve/main/ae.safetensors', folder: 'vae', file: 'ae.safetensors', bytes: BODY.length },
    ],
  };
  const [status] = await packStatus(null, [pack], { comfyRoots: [comfyDir] });
  assert.equal(status.known, true);
  assert.equal(status.offline, true);
  assert.equal(status.installed, true);
  assert.equal(status.missingBytes, 0);
});
