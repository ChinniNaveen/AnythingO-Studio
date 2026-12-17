import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { packageProject } from '../electron/storage-manager.mjs';

const makeTemp = async (prefix = 'zip-win-') => {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  return { dir, done: () => rm(dir, { recursive: true, force: true }) };
};

/** Parses central directory entry names from a PKZIP buffer (no external zip tools required). */
function readZipEntryNames(buf) {
  assert.ok(buf.length >= 22, 'zip file must be at least EOCD length');
  assert.equal(buf[0], 0x50, 'ZIP starts with P');
  assert.equal(buf[1], 0x4b, 'ZIP starts with K');
  assert.equal(buf[2], 0x03, 'ZIP starts with local header signature 0x03');
  assert.equal(buf[3], 0x04, 'ZIP starts with local header signature 0x04');

  let eocdOffset = -1;
  const minOffset = Math.max(0, buf.length - 65558);
  for (let i = buf.length - 22; i >= minOffset; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  assert.notEqual(eocdOffset, -1, 'End of Central Directory (0x06054b50) must be present');

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  const names = [];
  let pos = cdOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    assert.equal(buf.readUInt32LE(pos), 0x02014b50, `Central directory header at offset ${pos}`);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const rawName = buf.toString('utf8', pos + 46, pos + 46 + nameLen);
    names.push(rawName.replace(/\\/g, '/'));
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}

async function createSamplePackageFixture(base) {
  const projectRoot = path.join(base, "O'Brien's [Pack]");
  const filmRoot = path.join(projectRoot, 'films', 'Dawn');
  const extDir = path.join(base, 'External');

  await mkdir(path.join(projectRoot, 'flows'), { recursive: true });
  await mkdir(path.join(filmRoot, '03-stills'), { recursive: true });
  await mkdir(path.join(filmRoot, '06-video'), { recursive: true });
  await mkdir(extDir, { recursive: true });

  const extPortrait = path.join(extDir, 'hero.png');
  const pickedStill = path.join(filmRoot, '03-stills', 'shot-1.png');
  const pickedVideo = path.join(filmRoot, '06-video', 'shot-1-v2.mp4');
  const unpickedVideo = path.join(filmRoot, '06-video', 'shot-1-v1-unpicked.mp4');

  await writeFile(extPortrait, 'PORTRAIT-BYTES');
  await writeFile(pickedStill, 'STILL-BYTES');
  await writeFile(pickedVideo, 'PICKED-VIDEO-BYTES');
  await writeFile(unpickedVideo, 'UNPICKED-VIDEO-BYTES');

  await writeFile(path.join(filmRoot, 'flows-board.json'), JSON.stringify({
    shots: { '1.1': { mark: 'OK', pick: pickedVideo } },
    scenes: {},
  }, null, 2));
  await writeFile(path.join(filmRoot, 'flows-film-details.json'), JSON.stringify({
    filmName: 'Dawn',
    shotFrames: { '1.1': { start: pickedStill } },
    characters: { hero: { name: 'Hero', image: extPortrait } },
  }, null, 2));
  await writeFile(path.join(projectRoot, "O'Brien's [Pack].anythingo"), JSON.stringify({
    app: 'AnythingO Studio',
    kind: 'project',
    version: 2,
    name: "O'Brien's [Pack]",
    film: 'films/Dawn',
    workflows: [{ name: 'Main', file: 'flows/Main.flow' }],
    scenes: [],
    edits: [],
  }, null, 2));
  await writeFile(path.join(projectRoot, 'flows', 'Main.flow'), JSON.stringify({
    app: 'AnythingO Studio',
    version: 1,
    name: 'Main',
    filmProject: filmRoot,
    nodes: [],
    edges: [],
  }, null, 2));

  return { projectRoot, filmRoot };
}

test('packageProject with zip:true succeeds with empty PSModulePath and writes valid PK ZIP with expected root entries', async () => {
  const { dir, done } = await makeTemp();
  const hadPsModulePath = Object.prototype.hasOwnProperty.call(process.env, 'PSModulePath');
  const prevPsModulePath = process.env.PSModulePath;
  try {
    const fx = await createSamplePackageFixture(dir);
    const zipDest = path.join(dir, "Packaged O'Brien's [1].zip");

    // Pre-create a stale zip to verify overwrite succeeds cleanly too
    await writeFile(zipDest, 'STALE-ZIP-PLACEHOLDER');
    process.env.PSModulePath = '';

    const res = await packageProject({
      projectRoot: fx.projectRoot,
      filmRoot: fx.filmRoot,
      destPath: zipDest,
      mode: 'clean',
      zip: true,
    });

    assert.equal(res.zip, true);
    assert.equal(res.destPath, zipDest);

    const buf = await readFile(zipDest);
    const entries = readZipEntryNames(buf);

    // Expected files appear at zip root (no outer staging folder prefix)
    assert.ok(entries.includes("O'Brien's [Pack].anythingo"), 'project file at ZIP root');
    assert.ok(entries.includes('flows/Main.flow'), 'workflow at ZIP root');
    assert.ok(entries.includes('films/Dawn/flows-film-details.json'), 'film details at ZIP root');
    assert.ok(entries.includes('films/Dawn/03-stills/shot-1.png'), 'picked still at ZIP root');
    assert.ok(entries.includes('films/Dawn/06-video/shot-1-v2.mp4'), 'picked video at ZIP root');
    assert.ok(entries.includes('films/Dawn/media/hero.png'), 'collected external media at ZIP root');
    assert.ok(!entries.some((e) => e.includes('anythingo-pack-')), 'staging temp dir name must not wrap ZIP entries');
    assert.ok(!entries.some((e) => e.endsWith('shot-1-v1-unpicked.mp4')), 'clean mode excludes unpicked takes from ZIP');
  } finally {
    if (hadPsModulePath) process.env.PSModulePath = prevPsModulePath;
    else delete process.env.PSModulePath;
    await done();
  }
});

test('packageProject with zip:true succeeds even when PSModulePath is empty and PSModuleAutoLoadingPreference is None', async () => {
  const { dir, done } = await makeTemp('zip-win-none-');
  const hadPsModulePath = Object.prototype.hasOwnProperty.call(process.env, 'PSModulePath');
  const prevPsModulePath = process.env.PSModulePath;
  const hadAutoLoad = Object.prototype.hasOwnProperty.call(process.env, 'PSModuleAutoLoadingPreference');
  const prevAutoLoad = process.env.PSModuleAutoLoadingPreference;
  try {
    const fx = await createSamplePackageFixture(dir);
    const zipDest = path.join(dir, 'Restricted Env [Test].zip');

    process.env.PSModulePath = '';
    process.env.PSModuleAutoLoadingPreference = 'None';

    const res = await packageProject({
      projectRoot: fx.projectRoot,
      filmRoot: fx.filmRoot,
      destPath: zipDest,
      mode: 'full',
      zip: true,
    });

    assert.equal(res.zip, true);
    const buf = await readFile(zipDest);
    const entries = readZipEntryNames(buf);
    assert.ok(entries.includes('flows/Main.flow'), 'workflow packed even with autoloading disabled');
    assert.ok(entries.includes('films/Dawn/06-video/shot-1-v1-unpicked.mp4'), 'full mode keeps all takes in ZIP');
  } finally {
    if (hadPsModulePath) process.env.PSModulePath = prevPsModulePath;
    else delete process.env.PSModulePath;
    if (hadAutoLoad) process.env.PSModuleAutoLoadingPreference = prevAutoLoad;
    else delete process.env.PSModuleAutoLoadingPreference;
    await done();
  }
});
