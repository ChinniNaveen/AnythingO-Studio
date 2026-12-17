// Wave 4 (0.6.249): Project & Asset Drawer indexer, Offline Models & per-volume statfs,
// multi-move oldCopies tracking, and authoritative storage/packaging checks.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  ASSET_CATEGORIES,
  assertAssetPathAllowed,
  classifyAsset,
  indexProjectAssets,
} from '../electron/project-assets.mjs';
import {
  installPack,
  offlineFolders,
  packStatus,
  removePack,
} from '../electron/model-install.mjs';
import {
  chooseFolder,
  deleteOldCopy,
  loadChoice,
  moveModels,
} from '../electron/models-folder.mjs';
import { analyzeStorage, packageProject, pruneUnpickedTakes } from '../electron/storage-manager.mjs';

const makeTemp = () => mkdtemp(path.join(tmpdir(), 'anythingo-p4-'));
const makeLink = (target, linkPath) => symlink(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir');

test('project-assets: indexes and groups project & film files into plain-word categories, skipping caches and links', async () => {
  const dir = await makeTemp();
  const outside = await makeTemp();
  try {
    const projectRoot = path.join(dir, 'My Studio Project');
    const filmRoot = path.join(projectRoot, 'films', 'Dawn');
    await mkdir(path.join(projectRoot, 'flows'), { recursive: true });
    await mkdir(path.join(projectRoot, 'scenes'), { recursive: true });
    await mkdir(path.join(projectRoot, 'edits'), { recursive: true });
    await mkdir(path.join(projectRoot, 'media'), { recursive: true });
    await mkdir(path.join(projectRoot, 'outputs'), { recursive: true });
    await mkdir(path.join(projectRoot, '.history'), { recursive: true });
    await mkdir(path.join(filmRoot, '03-stills'), { recursive: true });
    await mkdir(path.join(filmRoot, '07-export'), { recursive: true });
    await mkdir(path.join(filmRoot, '.cut-cache'), { recursive: true });
    await mkdir(path.join(filmRoot, '.frames'), { recursive: true });
    await mkdir(path.join(filmRoot, '07-export', 'sound-review-123'), { recursive: true });

    await writeFile(path.join(projectRoot, 'My Studio Project.anythingo'), '{"name":"My Studio Project"}');
    await writeFile(path.join(projectRoot, 'flows', 'main.flow'), '{"name":"Main"}');
    await writeFile(path.join(projectRoot, 'scenes', 'city.scene'), '{"name":"City"}');
    await writeFile(path.join(projectRoot, 'edits', 'rough.cut.json'), '{"items":[]}');
    await writeFile(path.join(projectRoot, 'media', 'poster.png'), 'pngdata');
    await writeFile(path.join(projectRoot, 'outputs', 'render.mp4'), 'mp4data');
    await writeFile(path.join(projectRoot, '.history', 'old.json'), '{}');
    await writeFile(path.join(projectRoot, 'flows', 'main.prev.flow'), '{}');
    await writeFile(path.join(filmRoot, 'flows-film-details.json'), '{"title":"Dawn"}');
    await writeFile(path.join(filmRoot, '03-stills', 'shot-1.png'), 'stillbytes');
    await writeFile(path.join(filmRoot, '07-export', 'assembly.cut.json'), '{"items":[]}');
    await writeFile(path.join(filmRoot, '07-export', 'dawn-final.mp4'), 'exportbytes');
    await writeFile(path.join(filmRoot, '.cut-cache', 'proxy.mp4'), 'cache');
    await writeFile(path.join(filmRoot, '.frames', 'f001.png'), 'frame');
    await writeFile(path.join(filmRoot, '07-export', 'sound-review-123', 'preview.wav'), 'wav');

    // Symlink/junction to outside folder must be skipped during indexing and blocked by assertAssetPathAllowed
    await writeFile(path.join(outside, 'secret.txt'), 'nope');
    await makeLink(outside, path.join(projectRoot, 'media', 'escape-link'));

    const res = await indexProjectAssets({ projectRoot, filmRoot });
    assert.deepEqual(ASSET_CATEGORIES, ['all', 'film', 'workflows', 'scenes', 'edits', 'media', 'exports']);
    assert.equal(res.truncated, false);
    const names = res.items.map((i) => i.name).sort();
    assert.ok(!names.includes('old.json'), '.history must be excluded');
    assert.ok(!names.includes('main.prev.flow'), '.prev backups must be excluded');
    assert.ok(!names.includes('proxy.mp4'), '.cut-cache must be excluded');
    assert.ok(!names.includes('f001.png'), '.frames must be excluded');
    assert.ok(!names.includes('preview.wav'), 'sound-review-* must be excluded');
    assert.ok(!names.includes('secret.txt'), 'symlink/junction targets must not be indexed');

    // No duplicate entries even though filmRoot is inside projectRoot
    assert.equal(res.items.filter((i) => i.name === 'shot-1.png').length, 1);

    const byName = Object.fromEntries(res.items.map((i) => [i.name, i]));
    assert.equal(byName['main.flow'].category, 'workflows');
    assert.equal(byName['main.flow'].openKind, 'workflow');
    assert.equal(byName['city.scene'].category, 'scenes');
    assert.equal(byName['city.scene'].openKind, 'scene');
    assert.equal(byName['rough.cut.json'].category, 'edits');
    assert.equal(byName['assembly.cut.json'].category, 'edits');
    assert.equal(byName['assembly.cut.json'].openKind, 'cut');
    assert.equal(byName['dawn-final.mp4'].category, 'exports');
    assert.equal(byName['shot-1.png'].category, 'film');
    assert.equal(byName['shot-1.png'].isImage, true);
    assert.equal(byName['poster.png'].category, 'media');
    assert.equal(byName['poster.png'].isImage, true);
    assert.equal(byName['render.mp4'].category, 'media');
    assert.equal(byName['render.mp4'].isVideo, true);

    assert.equal(res.counts.all, res.items.length);
    assert.ok(res.counts.film >= 2);
    assert.ok(res.counts.workflows >= 2);
    assert.equal(res.counts.scenes, 1);
    assert.equal(res.counts.edits, 2);
    assert.equal(res.counts.exports, 1);

    // Search query filter
    const filtered = await indexProjectAssets({ projectRoot, filmRoot, query: 'dawn-final' });
    assert.equal(filtered.items.length, 1);
    assert.equal(filtered.items[0].name, 'dawn-final.mp4');

    // Max files truncation
    const capped = await indexProjectAssets({ projectRoot, filmRoot, maxFiles: 3 });
    assert.equal(capped.items.length, 3);
    assert.equal(capped.truncated, true);

    // Security checks: UNC rejected, path escaping via junction rejected, valid path allowed
    await assert.rejects(indexProjectAssets({ projectRoot: '\\\\server\\share\\proj' }), /Network folders/i);
    const okCheck = await assertAssetPathAllowed(path.join(projectRoot, 'flows', 'main.flow'), { projectRoot, filmRoot });
    assert.equal(okCheck.ok, true);
    const linkEscape = await assertAssetPathAllowed(path.join(projectRoot, 'media', 'escape-link', 'secret.txt'), { projectRoot, filmRoot });
    assert.equal(linkEscape.ok, false);
    const uncCheck = await assertAssetPathAllowed('\\\\server\\share\\file.png', { projectRoot, filmRoot });
    assert.equal(uncCheck.ok, false);
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test('project-assets: classifyAsset handles nested Studio subfolder conventions cleanly', () => {
  assert.equal(classifyAsset('03-stills/shot-1.png', 'shot-1.png'), 'film');
  assert.equal(classifyAsset('07-export/final-cut.mp4', 'final-cut.mp4'), 'exports');
  assert.equal(classifyAsset('07-export/main.cut.json', 'main.cut.json'), 'edits');
  assert.equal(classifyAsset('3d-scenes/alley.blend', 'alley.blend'), 'scenes');
  assert.equal(classifyAsset('flows/make-poster.flow', 'make-poster.flow'), 'workflows');
  assert.equal(classifyAsset('media/ref.jpg', 'ref.jpg'), 'media');
});

test('model-install: offline packStatus and removePack work from modelsFolder + records when ComfyUI is not running', async () => {
  const dir = await makeTemp();
  try {
    const modelsFolder = path.join(dir, 'AnythingO Models');
    const records = path.join(dir, 'records');
    await mkdir(path.join(modelsFolder, 'diffusion_models'), { recursive: true });
    await mkdir(path.join(modelsFolder, 'vae'), { recursive: true });
    await mkdir(records, { recursive: true });

    const modelPath = path.join(modelsFolder, 'diffusion_models', 'demo-video.gguf');
    const vaePath = path.join(modelsFolder, 'vae', 'demo-vae.safetensors');
    await writeFile(modelPath, 'a'.repeat(2048));
    await writeFile(vaePath, 'b'.repeat(1024));

    const packs = [
      {
        id: 'demo-pack',
        name: 'Demo Video Pack',
        files: [
          { url: 'https://huggingface.co/x/y/demo-video.gguf', folder: 'unet', file: 'demo-video.gguf', bytes: 2048 },
          { url: 'https://huggingface.co/x/y/demo-vae.safetensors', folder: 'vae', file: 'demo-vae.safetensors', bytes: 1024 },
        ],
      },
    ];
    await writeFile(
      path.join(records, 'demo-pack.json'),
      JSON.stringify({
        id: 'demo-pack',
        name: 'Demo Video Pack',
        files: [
          { path: modelPath, bytes: 2048 },
          { path: vaePath, bytes: 1024 },
        ],
      }),
    );

    // Offline folders resolved cleanly when ComfyUI is down
    const built = await offlineFolders({ modelsFolder, records, packs });
    assert.ok(built);
    assert.ok(built.diffusion_models.includes(path.join(modelsFolder, 'diffusion_models')));
    assert.ok(built.unet.includes(path.join(modelsFolder, 'diffusion_models')));

    // Offline packStatus reports known + installed + removable without ComfyUI running
    const status = (await packStatus(null, packs, { records, modelsFolder }))[0];
    assert.equal(status.known, true);
    assert.equal(status.offline, true);
    assert.equal(status.installed, true);
    assert.equal(status.canRemove, true);
    assert.equal(status.removeBytes, 3072);

    // Offline removePack deletes Studio-recorded files cleanly without ComfyUI running
    const removed = await removePack('demo-pack', { folders: null, records, packs, modelsFolder });
    assert.equal(removed.removed, 2);
    assert.equal(removed.bytes, 3072);
    await assert.rejects(stat(modelPath));
    await assert.rejects(stat(vaePath));

    // When neither folders, modelsFolder, nor records exist, backward-compatible unknown behavior stays intact
    assert.equal((await packStatus(null, packs))[0].known, false);
    await assert.rejects(removePack('demo-pack', { folders: null, records: '', packs }), /ComfyUI is not running/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('model-install: installPack checks free space per unique target volume (catches full second volume)', async () => {
  const dir = await makeTemp();
  const server = await new Promise((resolve) => {
    const s = createServer((_req, res) => { res.writeHead(200); res.end('ok'); });
    s.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const volA = path.join(dir, 'volA');
    const volB = path.join(dir, 'volB');
    const url = `http://127.0.0.1:${server.address().port}/f`;
    const pack = {
      id: 'split-vol',
      name: 'Split Volume Pack',
      files: [
        { url, folder: 'unet', file: 'a.gguf', bytes: 2e9 },
        { url, folder: 'vae', file: 'b.safetensors', bytes: 3e9 },
      ],
    };
    const folders = { unet: [volA], vae: [volB] };
    const checkedDirs = [];
    await assert.rejects(
      installPack('split-vol', {
        folders,
        packs: [pack],
        volumeKey: async (d) => path.resolve(d).toLowerCase(),
        freeBytes: async (d) => {
          checkedDirs.push(d);
          // volA has 500 GB free, volB only has 1.5 GB free (< 3 GB + 1 GB headroom!)
          return path.resolve(d) === path.resolve(volA) ? 500e9 : 1.5e9;
        },
      }),
      /needs 3 GB.*1 GB free/,
    );
    assert.equal(checkedDirs.length, 2, 'must check both unique volumes');
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('models-folder: tracks multiple oldCopies across sequential moves and deletes them individually', async () => {
  const dir = await makeTemp();
  try {
    const files = {
      choiceFile: path.join(dir, 'settings', 'models-folder.json'),
      configFile: path.join(dir, 'settings', 'comfyui-model-paths.yaml'),
      settings: path.join(dir, 'settings'),
      records: path.join(dir, 'settings', 'models'),
    };
    const folderA = (await chooseFolder(path.join(dir, 'FolderA'), files)).folder;
    await writeFile(path.join(folderA, 'diffusion_models', 'm1.safetensors'), 'x'.repeat(2000));

    // Move 1: A -> B
    const move1 = await moveModels(path.join(dir, 'FolderB'), files);
    assert.equal(move1.from, folderA);
    let choice = await loadChoice(files.choiceFile);
    assert.equal(choice.oldCopy.from, folderA);
    assert.equal(choice.oldCopies.length, 1);

    // Move 2: B -> C (before deleting A!)
    const move2 = await moveModels(path.join(dir, 'FolderC'), files);
    assert.equal(move2.from, path.join(dir, 'FolderB'));
    choice = await loadChoice(files.choiceFile);
    assert.equal(choice.oldCopy.from, path.join(dir, 'FolderB'));
    assert.deepEqual(choice.oldCopies.map((c) => c.from), [path.join(dir, 'FolderB'), folderA]);

    // Rejects arbitrary folder not listed in oldCopies
    await assert.rejects(deleteOldCopy({ ...files, from: path.join(dir, 'RandomFolder') }), /not an old models copy/i);

    // Delete newest old copy (B) -> promotes A to oldCopy
    const delB = await deleteOldCopy(files);
    assert.equal(delB.files, 1);
    choice = await loadChoice(files.choiceFile);
    assert.equal(choice.oldCopy.from, folderA);
    assert.deepEqual(choice.oldCopies.map((c) => c.from), [folderA]);

    // Delete remaining old copy (A) -> clears oldCopy & oldCopies cleanly
    const delA = await deleteOldCopy(files);
    assert.equal(delA.files, 1);
    choice = await loadChoice(files.choiceFile);
    assert.equal(choice.oldCopy, undefined);
    assert.equal(choice.oldCopies, undefined);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('storage-manager: authoritative server-side prune protects picked takes and packageProject blocks recursive destinations', async () => {
  const dir = await makeTemp();
  try {
    const projectRoot = path.join(dir, 'FilmProj');
    const filmRoot = path.join(projectRoot, 'films', 'Sky');
    await mkdir(path.join(filmRoot, '06-video'), { recursive: true });
    await mkdir(path.join(filmRoot, '07-export'), { recursive: true });
    const keptClip = path.join(filmRoot, '06-video', '1.1-v2.mp4');
    const rejectedClip = path.join(filmRoot, '06-video', '1.1-v1.mp4');
    const rawInterm = path.join(filmRoot, '06-video', '1.1-raw.mp4');
    await writeFile(keptClip, 'kept-video-bytes');
    await writeFile(rejectedClip, 'rejected-video-bytes');
    await writeFile(rawInterm, 'raw-intermediate-bytes');
    await writeFile(
      path.join(filmRoot, 'flows-film-details.json'),
      JSON.stringify({ shotVideos: { '1.1': '06-video/1.1-v2.mp4' } }),
    );
    await writeFile(path.join(projectRoot, 'FilmProj.anythingo'), JSON.stringify({ name: 'FilmProj', film: 'films/Sky' }));

    const analysis = await analyzeStorage({ projectRoot, filmRoot });
    assert.equal(analysis.projectBreakdown.unpickedTakes.count, 1);
    assert.equal(analysis.projectBreakdown.intermediates.count, 1);

    // Passing even a kept clip in candidate list must never delete it; only unpicked clip goes to trashFn
    const trashed = [];
    const pruneRes = await pruneUnpickedTakes([keptClip, rejectedClip], {
      filmRoot,
      projectRoot,
      allowPermanentFallback: false,
      trashFn: async (p) => { trashed.push(p); await rm(p, { force: true }); },
    });
    assert.equal(pruneRes.trashedCount, 1);
    assert.equal(trashed.length, 1);
    assert.equal(path.basename(trashed[0]), '1.1-v1.mp4');
    assert.ok(await readFile(keptClip, 'utf8'), 'picked clip must stay untouched');

    // Packaging into subfolder inside projectRoot is refused
    await assert.rejects(
      packageProject({ projectRoot, filmRoot, destPath: path.join(projectRoot, 'nested-pack'), mode: 'clean' }),
      /outside the project folder/i,
    );

    // Clean packaging outside projectRoot skips intermediates and succeeds
    const destClean = path.join(dir, 'Sky-clean-handoff');
    const packed = await packageProject({ projectRoot, filmRoot, destPath: destClean, mode: 'clean', zip: false });
    assert.equal(packed.mode, 'clean');
    assert.equal(packed.zip, false);
    assert.ok(packed.filesCopied >= 2);
    await assert.rejects(stat(path.join(destClean, 'films', 'Sky', '06-video', '1.1-raw.mp4')), 'clean package skips intermediates');
    assert.equal(await readFile(path.join(destClean, 'films', 'Sky', '06-video', '1.1-v2.mp4'), 'utf8'), 'kept-video-bytes');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('main.cjs & preload.cjs Phase 4 IPC security: OS-dialog-only project-package, realpath UNC checks, project-package-reveal, and ComfyUI input containment', async () => {
  const { readAllMainSources } = await import('./helpers/temp-dir.mjs');
  const mainSrc = readAllMainSources(path.resolve(import.meta.dirname, '..'));
  const preloadSrc = await readFile(new URL('../electron/preload.cjs', import.meta.url), 'utf8');

  // 1) project-package must never accept arbitrary renderer req.destPath, and must resolve realpath for UNC checks
  const pkgStart = mainSrc.indexOf("ipcMain.handle('project-package'");
  const pkgEnd = mainSrc.indexOf("ipcMain.handle('project-package-reveal'");
  assert.ok(pkgStart > 0 && pkgEnd > pkgStart, 'project-package and project-package-reveal must both be registered');
  const pkgBlock = mainSrc.slice(pkgStart, pkgEnd);
  assert.ok(!/req\??\.destPath/.test(pkgBlock), 'project-package must never allow renderer req.destPath dialog bypass');
  assert.match(pkgBlock, /resolveReal\(destPath\)/, 'project-package must resolve realpath of destination');
  assert.match(pkgBlock, /resolveReal\(path\.dirname\(destPath\)\)/, 'project-package must resolve realpath of destination parent');
  assert.match(pkgBlock, /lastPackagedDest\s*=/, 'project-package must record validated destination for reveal');

  // 2) project-package-reveal uses realpath + showItemInFolder/openPath and is exposed in preload
  const revealBlock = mainSrc.slice(pkgEnd, pkgEnd + 900);
  assert.match(revealBlock, /realpath\(lastPackagedDest\)/);
  assert.match(revealBlock, /shell\.showItemInFolder\(real\)/);
  assert.match(revealBlock, /shell\.openPath\(real\)/);
  assert.match(preloadSrc, /projectPackageReveal:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('project-package-reveal'\)/);

  // 3) storage-clean-cache verifies realpath(comfyDir) and isInsideReal(comfyDir, full) before deleting any ComfyUI/input file
  const cleanStart = mainSrc.indexOf("ipcMain.handle('storage-clean-cache'");
  const cleanEnd = mainSrc.indexOf("ipcMain.handle('storage-prune-unpicked'");
  const cleanBlock = mainSrc.slice(cleanStart, cleanEnd);
  const inputIdx = cleanBlock.indexOf('flows-photoreal-');
  const rmIdx = cleanBlock.indexOf('fs.promises.rm(full)', inputIdx);
  const guardIdx = cleanBlock.indexOf('isInsideReal(comfyDir, full', inputIdx);
  assert.ok(inputIdx > 0 && guardIdx > inputIdx && guardIdx < rmIdx, 'ComfyUI/input file deletion must be gated by isInsideReal(comfyDir, full)');
});
