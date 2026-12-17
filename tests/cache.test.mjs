// #228: Empty cache clears only files Studio makes again by itself, and a job's fresh files stay.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { mkdir, writeFile, utimes, rm, readdir, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { cacheParts, cacheSize, emptyCache } from '../electron/cache.mjs';

// A link to a folder. Windows lets a normal user make only junctions (a symlink needs Developer Mode), and Node sees a
// junction as a link too, so the same checks run on every system.
const link = (target, path) => symlink(target, path, process.platform === 'win32' ? 'junction' : 'dir');


const { studioFolders, SETTINGS } = createRequire(import.meta.url)('../electron/studio-folders.cjs');

test('Empty cache frees installers, old job files and clip lengths, and never touches keys, choices or a fresh job file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cache-'));
  try {
    const paths = studioFolders({ settings: dir });
    const now = Date.parse('2026-11-18T10:00:00Z');
    const old = new Date(now - 3 * 24 * 3600e3);
    await mkdir(paths.in('upgrades'), { recursive: true });
    await writeFile(join(paths.in('upgrades'), 'AnythingO-Studio-Setup-0.6.199.exe'), 'x'.repeat(5000));
    await mkdir(paths.in('filmTools'), { recursive: true });
    await writeFile(paths.in('filmTools', 'old.py'), 'x'.repeat(300)); await utimes(paths.in('filmTools', 'old.py'), old, old);
    await writeFile(paths.in('filmTools', 'running.py'), 'x'.repeat(200)); await utimes(paths.in('filmTools', 'running.py'), new Date(now - 60e3), new Date(now - 60e3));
    await writeFile(paths.in('mediaLengths'), '{}');
    await writeFile(paths.in('plugins'), '{"keys":"secret"}');
    await writeFile(paths.in('studio'), '{}');
    await link(join(dir, 'somewhere-else'), join(paths.in('filmTools'), 'link'));
    const parts = cacheParts(paths);
    // every part is a file Studio makes again by itself
    for (const part of parts) assert.equal(SETTINGS.find((s) => s.key === part.key).keep, 'no', part.key);
    const before = await cacheSize(parts, { now });
    assert.deepEqual(before, { bytes: 5302, files: 3, parts: [{ key: 'upgrades', what: 'Downloaded Studio installers', bytes: 5000 }, { key: 'filmTools', what: 'Short-lived files from finished jobs', bytes: 300 }, { key: 'mediaLengths', what: 'Remembered clip lengths', bytes: 2 }] });
    assert.equal((await cacheSize(parts, { now, skip: ['upgrades'] })).bytes, 302, 'an installer that is downloading is left');
    assert.deepEqual(await emptyCache(parts, { now }), { bytes: 5302, files: 3, left: 0 });
    assert.deepEqual((await readdir(paths.in('filmTools'))).sort(), ['link', 'running.py']);
    assert.deepEqual((await readdir(dir)).sort(), ['film-tools', 'plugins.json', 'studio.json', 'upgrades']);
    assert.deepEqual(await cacheSize(parts, { now }), { bytes: 0, files: 0, parts: [] });
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('an empty or missing cache frees nothing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cache-'));
  try {
    const parts = cacheParts(studioFolders({ settings: join(dir, 'not-there') }));
    assert.deepEqual(await cacheSize(parts), { bytes: 0, files: 0, parts: [] });
    assert.deepEqual(await emptyCache(parts), { bytes: 0, files: 0, left: 0 });
  } finally { await rm(dir, { recursive: true, force: true }); }
});
