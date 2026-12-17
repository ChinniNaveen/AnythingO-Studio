import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  scanWorkspaceMedia,
  findSiblingMatches,
  collectExternalMedia,
} from '../electron/media-health.mjs';

const makeTemp = async (prefix = 'media-health-') => {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  return { dir, done: () => rm(dir, { recursive: true, force: true }) };
};

test('scanWorkspaceMedia classifies ok, missing, external, auto-rebased moved files, and blocks UNC paths', async () => {
  const { dir, done } = await makeTemp();
  try {
    const projectRoot = path.join(dir, "O'Brien's Project");
    const filmRoot = path.join(projectRoot, 'films', 'Sky');
    const externalDir = path.join(dir, 'External Footage');
    await mkdir(path.join(projectRoot, 'flows'), { recursive: true });
    await mkdir(path.join(filmRoot, '03-stills'), { recursive: true });
    await mkdir(path.join(filmRoot, '06-video'), { recursive: true });
    await mkdir(path.join(filmRoot, '05-music'), { recursive: true });
    await mkdir(path.join(filmRoot, '07-export'), { recursive: true });
    await mkdir(path.join(filmRoot, '3d-scenes'), { recursive: true });
    await mkdir(externalDir, { recursive: true });

    const flowFile = path.join(projectRoot, 'flows', 'Main.flow');
    const stillOk = path.join(filmRoot, '03-stills', 's1-start.png');
    const clipOk = path.join(filmRoot, '06-video', 's1-v2.mp4');
    const musicOk = path.join(filmRoot, '05-music', 'theme.mp3');
    const glbOk = path.join(filmRoot, '3d-scenes', 'hero.glb');
    const extChar = path.join(externalDir, "hero's sheet.png");
    const extVoice = path.join(externalDir, 'voice-ref.wav');

    for (const f of [flowFile, stillOk, clipOk, musicOk, glbOk, extChar, extVoice]) {
      await writeFile(f, 'content');
    }

    const projectFile = path.join(projectRoot, "O'Brien's Project.anythingo");
    const cutFile = path.join(filmRoot, '07-export', 'trailer.cut.json');
    const sceneFile = path.join(filmRoot, '3d-scenes', 'scene-1.scene');

    const result = scanWorkspaceMedia({
      projectFile,
      projectData: {
        kind: 'project',
        name: "O'Brien's Project",
        film: 'films/Sky',
        workflows: [{
          name: 'Main',
          file: 'flows\\Main.flow',
          nodes: [{
            id: 'n1',
            data: {
              files: [{ name: 'ext', path: extChar }],
              execution: { motionLogo: 'Z:\\Missing\\logo.png' },
            },
          }],
        }],
        missing: [{ key: 'scenes', name: 'Lost 3D Scene', file: 'scenes\\lost.scene', why: 'the file is gone' }],
      },
      filmRoot,
      filmDetails: {
        // Legacy absolute moved from another PC -> auto-rebases to ok!
        shotFrames: { '1.1': { start: 'Z:\\OldPC\\OldName\\03-stills\\s1-start.png', end: '03-stills/missing-end.png' } },
        characters: {
          meera: { name: 'Meera', image: extChar, voice: { reference: extVoice } },
        },
        // UNC path must NEVER be probed and must be classified as missing/blocked
        shotVideos: { '1.2': '\\\\evil-server\\share\\leak.mp4' },
      },
      board: { shots: { '1.1': { pick: '06-video/s1-v2.mp4' } } },
      music: { chosen: '05-music/theme.mp3', cues: [{ id: 'c1', file: '05-music/theme.mp3' }], placed: [] },
      cutFile,
      cut: {
        lanes: [{
          id: 'video',
          kind: 'video',
          items: [
            { id: 'v1', path: '06-video/s1-v2.mp4' },
            { id: 'v2', path: 'Z:\\Gone\\missing-clip.mp4' },
          ],
        }],
      },
      sceneFile,
      scene: {
        characters: [{ name: 'Meera', reference: extChar, model: '3d-scenes/hero.glb' }],
        props: [{ kind: 'glb', name: 'Missing Prop', file: '3d-scenes/missing-chair.glb' }],
        music: { file: '05-music/theme.mp3' },
      },
    });

    // Check required shape on every item
    for (const bucket of [result.ok, result.missing, result.external]) {
      for (const item of bucket) {
        assert.ok(item.refId, 'refId present');
        assert.ok(item.kind, 'kind present');
        assert.ok(item.label, 'label present');
        assert.ok(typeof item.storedPath === 'string', 'storedPath is string');
        assert.ok(typeof item.resolvedPath === 'string', 'resolvedPath is string');
        assert.ok(typeof item.sourceFile === 'string', 'sourceFile is string');
      }
    }

    // Moved legacy still auto-rebased to ok!
    assert.ok(result.ok.some((i) => i.resolvedPath === stillOk), 'rebased moved still is ok');
    assert.ok(result.ok.some((i) => i.resolvedPath === clipOk), 'relative video is ok');
    assert.ok(result.ok.some((i) => i.resolvedPath === musicOk), 'relative music is ok');
    assert.ok(result.ok.some((i) => i.resolvedPath === glbOk), 'relative glb is ok');

    // External existing files detected
    assert.ok(result.external.some((i) => i.resolvedPath === extChar), 'external character sheet detected');
    assert.ok(result.external.some((i) => i.resolvedPath === extVoice), 'external voice ref detected');

    // Missing items detected (including projectData.missing, missing end frame, missing cut clip, missing prop, UNC)
    assert.ok(result.missing.some((i) => i.storedPath.includes('missing-end.png')));
    assert.ok(result.missing.some((i) => i.storedPath.includes('missing-clip.mp4')));
    assert.ok(result.missing.some((i) => i.storedPath.includes('missing-chair.glb')));
    assert.ok(result.missing.some((i) => i.storedPath.includes('lost.scene')));
    const uncItem = result.missing.find((i) => i.storedPath.startsWith('\\\\evil-server'));
    assert.ok(uncItem, 'UNC path placed in missing');
    assert.equal(uncItem.blocked, true);

    assert.equal(result.summary.missingCount, result.missing.length);
    assert.equal(result.summary.externalCount, result.external.length);
    assert.equal(result.summary.okCount, result.ok.length);
    assert.match(result.summary.headline, /couldn't be found/i);
    assert.match(result.summary.headline, /outside/i);
  } finally {
    await done();
  }
});

test('findSiblingMatches auto-matches flat siblings, nested relative subfolder offsets, and deep subfolder basenames', async () => {
  const { dir, done } = await makeTemp();
  try {
    // New moved tree:
    //   <dir>/NewDrive/Cast/hero.png  (user locates this one!)
    //   <dir>/NewDrive/Cast/villain.png
    //   <dir>/NewDrive/Voices/hero.wav
    //   <dir>/NewDrive/Shots/Scene1/clip-1.mp4
    //   <dir>/NewDrive/Cast/Extras/prop.glb
    const newRoot = path.join(dir, 'NewDrive');
    const castDir = path.join(newRoot, 'Cast');
    const voicesDir = path.join(newRoot, 'Voices');
    const shotsDir = path.join(newRoot, 'Shots', 'Scene1');
    const extrasDir = path.join(castDir, 'Extras');
    for (const d of [castDir, voicesDir, shotsDir, extrasDir]) await mkdir(d, { recursive: true });

    const newHero = path.join(castDir, 'hero.png');
    const newVillain = path.join(castDir, 'villain.png');
    const newVoice = path.join(voicesDir, 'hero.wav');
    const newClip = path.join(shotsDir, 'clip-1.mp4');
    const newProp = path.join(extrasDir, 'prop.glb');
    for (const f of [newHero, newVillain, newVoice, newClip, newProp]) await writeFile(f, 'x');

    const missingItems = [
      { refId: 'char:hero', storedPath: 'C:\\OldBackup\\Cast\\hero.png', resolvedPath: 'C:\\OldBackup\\Cast\\hero.png' },
      { refId: 'char:villain', storedPath: 'C:\\OldBackup\\Cast\\villain.png', resolvedPath: 'C:\\OldBackup\\Cast\\villain.png' },
      { refId: 'voice:hero', storedPath: 'C:\\OldBackup\\Voices\\hero.wav', resolvedPath: 'C:\\OldBackup\\Voices\\hero.wav' },
      { refId: 'clip:1', storedPath: 'C:\\OldBackup\\Shots\\Scene1\\clip-1.mp4', resolvedPath: 'C:\\OldBackup\\Shots\\Scene1\\clip-1.mp4' },
      { refId: 'prop:1', storedPath: 'E:\\TotallyElsewhere\\prop.glb', resolvedPath: 'E:\\TotallyElsewhere\\prop.glb' },
      { refId: 'gone:1', storedPath: 'C:\\OldBackup\\Cast\\truly-gone.png', resolvedPath: 'C:\\OldBackup\\Cast\\truly-gone.png' },
    ];

    const matches = findSiblingMatches(missingItems, 'C:\\OldBackup\\Cast\\hero.png', newHero);
    const byId = Object.fromEntries(matches.map((m) => [m.refId, m]));

    // Original located item itself is NOT duplicated in sibling matches
    assert.equal(byId['char:hero'], undefined);
    // Flat sibling in same folder
    assert.equal(byId['char:villain']?.newPath, newVillain);
    assert.equal(byId['char:villain']?.oldPath, 'C:\\OldBackup\\Cast\\villain.png');
    // Parent-level relative subfolder offset (Voices/hero.wav)
    assert.equal(byId['voice:hero']?.newPath, newVoice);
    // Deep relative subfolder offset (Shots/Scene1/clip-1.mp4)
    assert.equal(byId['clip:1']?.newPath, newClip);
    // Basename walk under located new directory (Extras/prop.glb)
    assert.equal(byId['prop:1']?.newPath, newProp);
    // Missing file that does not exist anywhere is not matched
    assert.equal(byId['gone:1'], undefined);

    // UNC destination rejected
    assert.throws(() => findSiblingMatches(missingItems, 'C:\\Old\\hero.png', '\\\\server\\share\\hero.png'), /network/i);

    // Cross-OS relocation (POSIX paths moved onto Windows drive!) matches nested relative offsets too
    const crossOsMissing = [
      { refId: 'posix:hero', storedPath: '/Users/alice/Backup/Cast/hero.png', resolvedPath: '/Users/alice/Backup/Cast/hero.png' },
      { refId: 'posix:voice', storedPath: '/Users/alice/Backup/Voices/hero.wav', resolvedPath: '/Users/alice/Backup/Voices/hero.wav' },
    ];
    const crossMatches = findSiblingMatches(crossOsMissing, '/Users/alice/Backup/Cast/hero.png', newHero);
    assert.equal(crossMatches.length, 1);
    assert.equal(crossMatches[0].refId, 'posix:voice');
    assert.equal(crossMatches[0].newPath, newVoice);

    // Passing storedPath (when storedPath !== resolvedPath) must NOT return the located item as a sibling of itself
    const storedAliasMissing = [
      { refId: 'self:hero', storedPath: 'Cast/hero.png', resolvedPath: 'C:\\OldBackup\\Cast\\hero.png' },
      { refId: 'sib:villain', storedPath: 'Cast/villain.png', resolvedPath: 'C:\\OldBackup\\Cast\\villain.png' },
    ];
    const aliasMatches = findSiblingMatches(storedAliasMissing, 'Cast/hero.png', newHero);
    assert.deepEqual(aliasMatches.map((m) => m.refId), ['sib:villain']);
    assert.equal(aliasMatches[0].newPath, newVillain);
  } finally {
    await done();
  }
});

test('collectExternalMedia copies external files with SHA-256 dedup, never clobbers same-size different files, and keeps originals untouched', async () => {
  const { dir, done } = await makeTemp();
  try {
    const filmRoot = path.join(dir, 'My Film');
    const mediaDir = path.join(filmRoot, 'media');
    const extA = path.join(dir, 'External A');
    const extB = path.join(dir, 'External B');
    await mkdir(mediaDir, { recursive: true });
    await mkdir(extA, { recursive: true });
    await mkdir(extB, { recursive: true });

    // Pre-existing file in media/ with exact same 10-byte length as extA/same.png, but DIFFERENT bytes!
    const existingSameName = path.join(mediaDir, 'same.png');
    await writeFile(existingSameName, 'AAAAAAAAAA'); // 10 bytes

    // Pre-existing file in media/ with exact same content as extA/already.wav -> must be REUSED!
    const existingAlready = path.join(mediaDir, 'already.wav');
    await writeFile(existingAlready, 'IDENTICAL-AUDIO-BYTES');

    const extDiffSameSize = path.join(extA, 'same.png');
    await writeFile(extDiffSameSize, 'BBBBBBBBBB'); // 10 bytes, DIFFERENT SHA-256!

    const extSameAsExisting = path.join(extA, 'already.wav');
    await writeFile(extSameAsExisting, 'IDENTICAL-AUDIO-BYTES');

    const extFresh1 = path.join(extA, "O'Brien clip.mp4");
    await writeFile(extFresh1, 'UNIQUE-VIDEO-DATA-123');

    // Different name in another folder, IDENTICAL bytes to extFresh1 -> SHA-256 deduped!
    const extDupContent = path.join(extB, 'renamed-copy.mp4');
    await writeFile(extDupContent, 'UNIQUE-VIDEO-DATA-123');

    const items = [
      { refId: 'r1', storedPath: extDiffSameSize, resolvedPath: extDiffSameSize },
      { refId: 'r2', storedPath: extSameAsExisting, resolvedPath: extSameAsExisting },
      { refId: 'r3', storedPath: extFresh1, resolvedPath: extFresh1 },
      { refId: 'r4', storedPath: extDupContent, resolvedPath: extDupContent },
      { refId: 'r5', storedPath: extFresh1, resolvedPath: extFresh1 }, // duplicate ref to same path
    ];

    const res = await collectExternalMedia(items, mediaDir, { root: filmRoot });

    // Original same.png was NEVER overwritten; new file got unique name "same 2.png"!
    assert.equal(await readFile(existingSameName, 'utf8'), 'AAAAAAAAAA');
    assert.equal(res.rewriteMap[extDiffSameSize], 'media/same 2.png');
    assert.equal(await readFile(path.join(mediaDir, 'same 2.png'), 'utf8'), 'BBBBBBBBBB');

    // Identical existing already.wav was REUSED without creating "already 2.wav"
    assert.equal(res.rewriteMap[extSameAsExisting], 'media/already.wav');

    // Fresh clip copied once, and renamed duplicate with same SHA-256 reused it!
    assert.equal(res.rewriteMap[extFresh1], "media/O'Brien clip.mp4");
    assert.equal(res.rewriteMap[extDupContent], "media/O'Brien clip.mp4");

    // Originals remain untouched
    assert.equal(await readFile(extDiffSameSize, 'utf8'), 'BBBBBBBBBB');
    assert.equal(await readFile(extFresh1, 'utf8'), 'UNIQUE-VIDEO-DATA-123');

    // No temp .part files left in mediaDir
    const filesInMedia = (await readdir(mediaDir)).sort();
    assert.deepEqual(filesInMedia, ["O'Brien clip.mp4", 'already.wav', 'same 2.png', 'same.png']);
    assert.equal(res.copied.length, 2);
    assert.equal(res.reused.length, 2);

    // Custom hashCopyFn injection works
    const customCopied = [];
    const extCustom = path.join(extB, 'custom.png');
    await writeFile(extCustom, 'CUSTOM-BYTES');
    const customRes = await collectExternalMedia(
      [{ refId: 'c1', storedPath: extCustom, resolvedPath: extCustom }],
      mediaDir,
      {
        root: filmRoot,
        hashCopyFn: async (src, dst) => {
          customCopied.push({ src, dst });
          await writeFile(dst, await readFile(src));
        },
      },
    );
    assert.equal(customCopied.length, 1);
    assert.equal(customRes.rewriteMap[extCustom], 'media/custom.png');
  } finally {
    await done();
  }
});
