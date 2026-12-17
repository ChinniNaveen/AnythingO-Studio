// #228: one models folder for Studio and ComfyUI. Studio writes its own ComfyUI file and never touches ComfyUI's.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, rm, readdir, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { createRequire } from 'node:module';
import { MODEL_KINDS, comfyConfig, yamlText, parseDiskLines, placesFor, loadChoice, checkFolder, chooseFolder, ensureConfig, comfyUses, withConfigArg, FOLDER_NAME, listFiles, folderSize, moveModels, deleteOldCopy, foldersOverlap } from '../electron/models-folder.mjs';
import { ADDON_FOLDERS } from '../src/model-addons.mjs';

// A link to a folder. Windows lets a normal user make only junctions (a symlink needs Developer Mode), and Node sees a
// junction as a link too, so the same checks run on every system.
const link = (target, path) => symlink(target, path, process.platform === 'win32' ? 'junction' : 'dir');


const require = createRequire(import.meta.url);
const temp = () => mkdtemp(join(tmpdir(), 'models-folder-'));

test('the ComfyUI file puts the folder first for every kind of model, in the new names, and keeps backslashes', () => {
  const text = comfyConfig("D:\\AnythingO Models\\Naveen's");
  assert.match(text, /^anythingo_studio:$/m);
  assert.match(text, /^ {4}base_path: 'D:\\AnythingO Models\\Naveen''s'$/m); // YAML single quotes: '' is one quote, \ stays
  assert.match(text, /^ {4}is_default: true$/m);
  for (const kind of MODEL_KINDS) assert.match(text, new RegExp(`^ {4}${kind}: ${kind}$`, 'm'));
  assert.ok(!MODEL_KINDS.includes('unet') && !MODEL_KINDS.includes('clip'), 'ComfyUI reads the old names as the new ones');
  for (const kind of ADDON_FOLDERS) assert.ok(MODEL_KINDS.includes({ unet: 'diffusion_models', clip: 'text_encoders' }[kind] || kind), kind);
  assert.throws(() => yamlText('D:\\a\nb'), /line break/);
});

test('drives: the one with the most free space is suggested, never a USB drive or one under 30 GB', () => {
  const kinds = parseDiskLines('C|NVMe|SSD\r\nD|SATA|SSD\nE|USB|HDD\nnot a line\nF||\n');
  assert.deepEqual(kinds, { C: { bus: 'NVMe', media: 'SSD' }, D: { bus: 'SATA', media: 'SSD' }, E: { bus: 'USB', media: 'HDD' }, F: { bus: '', media: '' } });
  const drives = [{ root: 'C:\\', freeBytes: 109e9, ...kinds.C }, { root: 'D:\\', freeBytes: 52e9, ...kinds.D }, { root: 'E:\\', freeBytes: 900e9, ...kinds.E }, { root: 'F:\\', freeBytes: 20e9 }];
  const places = placesFor(drives, { platform: 'win32' });
  assert.deepEqual(places.map((p) => p.folder), ['C:\\AnythingO Models', 'D:\\AnythingO Models', 'E:\\AnythingO Models', 'F:\\AnythingO Models']);
  assert.deepEqual(places.map((p) => p.suggested), [true, false, false, false]);
  assert.equal(places[2].slow, true);
  assert.equal(places[0].disk, 'ssd');
  // only slow or small drives: nothing is suggested, the person decides
  assert.equal(placesFor([{ root: 'E:\\', freeBytes: 900e9, bus: 'USB' }, { root: 'F:\\', freeBytes: 10e9 }], { platform: 'win32' }).some((p) => p.suggested), false);
  // a hard disk comes after an SSD with less room
  assert.equal(placesFor([{ root: 'G:\\', freeBytes: 800e9, bus: 'SATA', media: 'HDD' }, { root: 'D:\\', freeBytes: 60e9, bus: 'SATA', media: 'SSD' }], { platform: 'win32' })[0].root, 'D:\\');
  // a Mac or Linux has one place, in the home folder; an unreadable drive is left out
  assert.deepEqual(placesFor([{ root: '/home/me', freeBytes: 200e9 }, { root: '/x', freeBytes: NaN }], { platform: 'linux', home: '/home/me' }).map((p) => p.folder), [posix.join('/home/me', FOLDER_NAME)]);
  assert.deepEqual(placesFor(null), []);
});

test('a folder must be a whole path, not a drive, not the settings folder, and one Studio can write to', async () => {
  const dir = await temp();
  try {
    await assert.rejects(checkFolder('models'), /whole folder path/);
    await assert.rejects(checkFolder(''), /whole folder path/);
    await assert.rejects(checkFolder('/'), /not the whole drive/);
    await assert.rejects(checkFolder(join(dir, 'settings', 'models'), { settings: join(dir, 'settings') }), /outside AnythingO Studio's settings folder/);
    await assert.rejects(checkFolder(join(dir, 'Settings'), { settings: join(dir, 'settings'), platform: 'win32' }), /outside/); // Windows ignores case
    const blocked = join(dir, 'a-file');
    await writeFile(blocked, 'x');
    await assert.rejects(checkFolder(join(blocked, 'inside')), /could not make that folder/);
    const ok = await checkFolder(join(dir, 'Models'));
    assert.equal(ok.folder, join(dir, 'Models'));
    assert.ok(ok.freeBytes > 0);
    assert.deepEqual(await readdir(ok.folder), [], 'the write test leaves nothing behind');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('choosing writes the subfolders and the ComfyUI file, then the choice; a failure keeps the old choice', async () => {
  const dir = await temp();
  const files = { choiceFile: join(dir, 'settings', 'models-folder.json'), configFile: join(dir, 'settings', 'comfyui-model-paths.yaml'), settings: join(dir, 'settings') };
  try {
    assert.equal(await loadChoice(files.choiceFile), null);
    assert.equal(await ensureConfig(files), false, 'no choice: no file, ComfyUI starts as before');
    const first = await chooseFolder(join(dir, 'Models'), { ...files, now: () => new Date('2026-11-18T03:00:00Z') });
    assert.equal(first.folder, join(dir, 'Models'));
    assert.deepEqual((await readdir(first.folder)).sort(), [...MODEL_KINDS].sort());
    assert.equal(await readFile(files.configFile, 'utf8'), comfyConfig(first.folder));
    assert.deepEqual(await loadChoice(files.choiceFile), { folder: first.folder, chosen: '2026-11-18T03:00:00.000Z' });
    assert.deepEqual((await readdir(join(dir, 'settings'))).sort(), ['comfyui-model-paths.yaml', 'models-folder.json'], 'no temporary files left');
    await assert.rejects(chooseFolder('relative', files), /whole folder path/);
    assert.equal((await loadChoice(files.choiceFile)).folder, first.folder);
    // the ComfyUI file is made again from the choice when it is deleted or changed by hand
    await rm(files.configFile);
    assert.equal(await ensureConfig(files), true);
    assert.equal(await readFile(files.configFile, 'utf8'), comfyConfig(first.folder));
    await writeFile(files.configFile, 'broken: [');
    await ensureConfig(files);
    assert.equal(await readFile(files.configFile, 'utf8'), comfyConfig(first.folder));
    // a broken choice file counts as no choice
    await writeFile(files.choiceFile, '{"folder": "relative/path"}');
    assert.equal(await loadChoice(files.choiceFile), null);
    await writeFile(files.choiceFile, 'not json');
    assert.equal(await loadChoice(files.choiceFile), null);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('ComfyUI is using the folder only when it is first for video models', () => {
  const folder = 'D:\\AnythingO Models';
  const ours = 'D:\\AnythingO Models\\diffusion_models';
  const own = 'D:\\ComfyUI\\models\\diffusion_models';
  assert.equal(comfyUses(null, folder), 'unknown');
  assert.equal(comfyUses({ diffusion_models: [ours, own] }, folder, 'win32'), 'using');
  assert.equal(comfyUses({ diffusion_models: ['d:\\anythingo models\\DIFFUSION_MODELS', own] }, folder, 'win32'), 'using');
  assert.equal(comfyUses({ diffusion_models: [own, ours] }, folder, 'win32'), 'listed');
  assert.equal(comfyUses({ diffusion_models: [own] }, folder, 'win32'), 'not');
  assert.equal(comfyUses({ diffusion_models: [own] }, '', 'win32'), 'not');
  assert.equal(comfyUses({}, folder, 'win32'), 'not');
});

test('ComfyUI gets the file once in its start arguments; the saved arguments are not changed', () => {
  const file = 'C:\\Users\\me\\AppData\\Roaming\\AnythingOFlow\\comfyui-model-paths.yaml';
  const args = '-s "D:\\ComfyUI\\main.py" --windows-standalone-build';
  const once = withConfigArg(args, file);
  assert.equal(once, `${args} --extra-model-paths-config "${file}"`);
  assert.equal(withConfigArg(once, file), once);
  assert.equal(withConfigArg('', file), `--extra-model-paths-config "${file}"`);
});

test('Studio starts ComfyUI with the extra arguments, keeps the saved ones, and a broken extra never stops the start', async () => {
  const dir = await temp();
  try {
    const { createStudio } = require('../electron/studio.cjs');
    const script = join(dir, 'tool.js');
    const out = join(dir, 'args.txt');
    await writeFile(script, `require('fs').writeFileSync(${JSON.stringify(out)}, JSON.stringify(process.argv.slice(2)));`);
    const studio = createStudio(dir, { extraArgs: async (tool) => `${tool.args} --extra-model-paths-config "${join(dir, 'x y.yaml')}"` });
    studio.save({ tools: [{ id: 'comfy', name: 'ComfyUI', url: 'http://127.0.0.1:1/', command: process.execPath, args: `"${script}" --port 1` }] });
    await studio.start('comfy');
    for (let i = 0; i < 50 && !(await readFile(out, 'utf8').catch(() => '')); i += 1) await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(JSON.parse(await readFile(out, 'utf8')), ['--port', '1', '--extra-model-paths-config', join(dir, 'x y.yaml')]);
    assert.equal(studio.read().tools[0].args, `"${script}" --port 1`, 'the saved arguments stay as they were');
    studio.stop();
    await rm(out);
    const broken = createStudio(dir, { extraArgs: async () => { throw new Error('no'); } });
    await broken.start('comfy');
    for (let i = 0; i < 50 && !(await readFile(out, 'utf8').catch(() => '')); i += 1) await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(JSON.parse(await readFile(out, 'utf8')), ['--port', '1']);
    broken.stop();
  } finally { await rm(dir, { recursive: true, force: true }); }
});

const setUp = async () => {
  const dir = await temp();
  const files = { choiceFile: join(dir, 'settings', 'models-folder.json'), configFile: join(dir, 'settings', 'comfyui-model-paths.yaml'), settings: join(dir, 'settings'), records: join(dir, 'settings', 'models') };
  const old = (await chooseFolder(join(dir, 'Old'), files)).folder;
  await writeFile(join(old, 'diffusion_models', 'wan.safetensors'), 'a'.repeat(3000));
  await writeFile(join(old, 'vae', 'wan_vae.safetensors'), 'b'.repeat(1000));
  await mkdir(join(old, 'loras', 'mine'), { recursive: true });
  await writeFile(join(old, 'loras', 'mine', 'style.safetensors'), 'c'.repeat(500));
  await mkdir(files.records, { recursive: true });
  await writeFile(join(files.records, 'wan22.json'), JSON.stringify({ id: 'wan22', name: 'Wan', files: [{ path: join(old, 'diffusion_models', 'wan.safetensors'), bytes: 3000 }, { path: join(dir, 'ComfyUI', 'models', 'vae', 'other.safetensors'), bytes: 9 }] }));
  return { dir, files, old };
};

test('moving copies every file, checks sizes, moves the install records, then switches; the old copy stays', async () => {
  const { dir, files, old } = await setUp();
  try {
    const steps = [];
    const result = await moveModels(join(dir, 'New'), { ...files, onProgress: (p) => steps.push(p) });
    const to = join(dir, 'New');
    assert.deepEqual(result, { from: old, to, files: 3, bytes: 4500, records: 1 });
    assert.deepEqual(await listFiles(to), await listFiles(old), 'same files, same sizes');
    assert.equal((await loadChoice(files.choiceFile)).folder, to);
    assert.equal(await readFile(files.configFile, 'utf8'), comfyConfig(to));
    const record = JSON.parse(await readFile(join(files.records, 'wan22.json'), 'utf8'));
    assert.equal(record.files[0].path, join(to, 'diffusion_models', 'wan.safetensors'));
    assert.equal(record.files[1].path, join(dir, 'ComfyUI', 'models', 'vae', 'other.safetensors'), 'a file outside the folder is left as it was');
    assert.equal(steps.at(-1).step, 'check');
    assert.equal(steps.filter((s) => s.step === 'copy').at(-1).doneBytes, 4500);
    assert.deepEqual(await folderSize(old), { files: 3, bytes: 4500 }, 'nothing deleted without a yes');
    // deleting the old copy removes only what is also in the new folder, then the empty folders
    await writeFile(join(old, 'vae', 'not-copied.txt'), 'mine');
    assert.deepEqual((await loadChoice(files.choiceFile)).oldCopy, { from: old, bytes: 4500 }, 'the offer to delete is kept with the choice');
    await writeFile(join(old, 'notes.txt'), 'kept outside the model folders');
    assert.deepEqual(await deleteOldCopy(files), { files: 3, bytes: 4500, kept: 1, busy: 0 });
    assert.equal((await loadChoice(files.choiceFile)).oldCopy, undefined, 'once deleted, the offer goes');
    await assert.rejects(deleteOldCopy(files), /no old copy/);
    assert.deepEqual(await listFiles(old), [{ rel: join('vae', 'not-copied.txt'), bytes: 4 }]);
    assert.deepEqual((await readdir(old)).sort(), ['notes.txt', 'vae'], 'empty model folders are gone; the one with a file and anything else stay');
    assert.deepEqual(await folderSize(to), { files: 3, bytes: 4500 });
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('a move that cannot finish leaves the old folder in use and every old file where it was', async () => {
  const { dir, files, old } = await setUp();
  try {
    const before = await listFiles(old);
    await assert.rejects(moveModels(old, files), /already in use/);
    await assert.rejects(moveModels(join(old, 'inside'), files), /the one in use, or inside it/);
    await assert.rejects(moveModels(join(dir, 'Full'), { ...files, freeOf: async () => 2000 }), /need 0\.0 GB and that drive has 0\.0 GB free/);
    const stop = new AbortController();
    await assert.rejects(moveModels(join(dir, 'Stopped'), { ...files, signal: stop.signal, onProgress: (p) => { if (p.file >= 1) stop.abort(); } }), /Stopped/);
    assert.ok(!(await listFiles(join(dir, 'Stopped'))).some((f) => f.rel.endsWith('.moving')), 'no half-copied file is left');
    assert.equal((await loadChoice(files.choiceFile)).folder, old);
    assert.deepEqual(await listFiles(old), before);
    assert.equal(JSON.parse(await readFile(join(files.records, 'wan22.json'), 'utf8')).files[0].path, join(old, 'diffusion_models', 'wan.safetensors'));
    // a second try carries on: files already there with the same size are kept
    const again = await moveModels(join(dir, 'Stopped'), files);
    assert.equal(again.files, 3);
    assert.deepEqual(await listFiles(join(dir, 'Stopped')), before);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('with no folder chosen there is nothing to move or delete', async () => {
  const dir = await temp();
  try {
    const files = { choiceFile: join(dir, 'none.json'), configFile: join(dir, 'c.yaml') };
    await assert.rejects(moveModels(join(dir, 'New'), files), /nothing to move/);
    await assert.rejects(deleteOldCopy(files), /nothing is deleted/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('the same folder reached through a link is never moved into or deleted (review, blocking)', async () => {
  const { dir, files, old } = await setUp();
  try {
    const linked = join(dir, 'Link');
    await link(old, linked);
    assert.equal(await foldersOverlap(linked, old), true);
    assert.equal(await foldersOverlap(join(dir, 'Elsewhere'), old), false);
    await assert.rejects(moveModels(linked, files), /the one in use, or inside it, or holds it/);
    // a move whose old copy turns out to be the folder in use (a link made after the move) deletes nothing
    const to = (await moveModels(join(dir, 'New'), files)).to;
    await rm(old, { recursive: true });
    await link(to, old);
    await assert.rejects(deleteOldCopy(files), /the folder in use/);
    assert.deepEqual(await folderSize(to), { files: 3, bytes: 4500 }, 'nothing deleted');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('only the model subfolders are moved; a link inside them stops the move; a ComfyUI or home folder is refused', async () => {
  const { dir, files, old } = await setUp();
  try {
    await writeFile(join(old, 'my-notes.txt'), 'not a model');
    assert.deepEqual((await listFiles(old)).map((f) => f.rel).sort(), [join('diffusion_models', 'wan.safetensors'), join('loras', 'mine', 'style.safetensors'), join('vae', 'wan_vae.safetensors')].sort());
    await link(join(dir, 'elsewhere'), join(old, 'loras', 'shortcut'));
    await assert.rejects(moveModels(join(dir, 'New'), files), /is a shortcut to another place/);
    await rm(join(old, 'loras', 'shortcut'), { recursive: true, force: true }); // recursive, so it works when the link is a Windows junction too
    const comfy = join(dir, 'ComfyUI_windows_portable');
    await mkdir(join(comfy, 'python_embeded'), { recursive: true });
    await assert.rejects(checkFolder(comfy), /is ComfyUI itself/);
    await mkdir(join(dir, 'git-comfy', 'comfy'), { recursive: true });
    await writeFile(join(dir, 'git-comfy', 'main.py'), '');
    await assert.rejects(checkFolder(join(dir, 'git-comfy')), /is ComfyUI itself/);
    await assert.rejects(checkFolder(dir, { settings: join(dir, 'settings') }), /not one that holds it/);
    await assert.rejects(checkFolder(join(dir, '100%Models')), /no % or \$/);
    await assert.rejects(checkFolder(join(dir, '$HOME')), /no % or \$/);
    // a folder in use that holds models is moved, never just switched (a screen that was out of date can't hide them)
    await assert.rejects(chooseFolder(join(dir, 'Other'), files), /holds models, so they need to be moved/);
    assert.equal((await loadChoice(files.choiceFile)).folder, old);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('on Windows a drive whose kind is unknown is never suggested, even with the most room', () => {
  const places = placesFor([{ root: 'C:\\', freeBytes: 50e9, bus: 'NVMe' }, { root: 'E:\\', freeBytes: 900e9 }], { platform: 'win32' });
  assert.deepEqual(places.map((p) => [p.root, p.suggested]), [['E:\\', false], ['C:\\', true]]);
  assert.equal(placesFor([{ root: 'E:\\', freeBytes: 900e9 }, { root: 'F:\\', freeBytes: 90e9 }], { platform: 'win32' }).some((p) => p.suggested), false, 'PowerShell failed: nothing is suggested');
});
