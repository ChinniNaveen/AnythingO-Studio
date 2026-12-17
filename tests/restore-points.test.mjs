import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  saveRestorePoint,
  listRestorePoints,
  restoreFromPoint,
  trashOrDelete,
} from '../electron/restore-points.mjs';

const makeTemp = async (prefix = 'restore-pts-') => {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  return { dir, done: () => rm(dir, { recursive: true, force: true }) };
};

test('saveRestorePoint saves timestamped snapshots with metadata, deduplicates consecutive identical content, and prunes per target file', async () => {
  const { dir, done } = await makeTemp();
  try {
    const filmDir = path.join(dir, "O'Brien's Film");
    await mkdir(filmDir, { recursive: true });
    const boardFile = path.join(filmDir, 'flows-board.json');
    const detailsFile = path.join(filmDir, 'flows-film-details.json');

    // Missing target file skips gracefully
    const missingRes = await saveRestorePoint(boardFile);
    assert.equal(missingRes.saved, false);
    assert.equal(missingRes.skipped, true);

    // First snapshot
    await writeFile(boardFile, JSON.stringify({ shots: { '1.1': { mark: 'TODO' } }, scenes: { '1': {} } }, null, 2));
    const s1 = await saveRestorePoint(boardFile, { maxSnapshots: 3, summary: 'First rough board' });
    assert.equal(s1.saved, true);
    assert.equal(s1.deduplicated, false);
    assert.equal(path.dirname(s1.file), path.join(filmDir, '.history'));
    assert.match(path.basename(s1.file), /^flows-board\.json\.\d{8}T\d{9}Z-[0-9a-f]{6}\.json$/);
    assert.equal(s1.meta.originalName, 'flows-board.json');
    assert.equal(s1.meta.summary, 'First rough board');
    assert.ok(s1.meta.bytes > 0);
    assert.ok(s1.meta.savedAt);

    // Identical consecutive save deduplicates
    const dup = await saveRestorePoint(boardFile, { maxSnapshots: 3, summary: 'Duplicate save' });
    assert.equal(dup.saved, false);
    assert.equal(dup.deduplicated, true);
    assert.equal(dup.file, s1.file);

    // Snapshot of a DIFFERENT file in the same .history folder must not be pruned by boardFile
    await writeFile(detailsFile, JSON.stringify({ filmName: "O'Brien's Film", shotFrames: {} }));
    const d1 = await saveRestorePoint(detailsFile, { maxSnapshots: 3, summary: 'Details v1' });
    assert.equal(d1.saved, true);

    // Save 3 more distinct board versions -> maxSnapshots=3 keeps newest 3, prunes oldest
    for (let i = 2; i <= 4; i += 1) {
      await new Promise((r) => setTimeout(r, 15));
      await writeFile(boardFile, JSON.stringify({ shots: { '1.1': { mark: 'OK', note: `v${i}` } }, scenes: { '1': {} } }));
      const saved = await saveRestorePoint(boardFile, { maxSnapshots: 3, summary: `Board v${i}` });
      assert.equal(saved.saved, true);
    }

    const boardList = await listRestorePoints(boardFile);
    assert.equal(boardList.length, 3);
    assert.deepEqual(boardList.map((x) => x.summary), ['Board v4', 'Board v3', 'Board v2']);
    assert.ok(boardList[0].displayTime.length > 0);
    assert.match(boardList[0].sizeLabel, /\d+(\.\d+)?\s*(B|KB|MB)/);

    // Separate target file's snapshot survived untouched
    const detailsList = await listRestorePoints(detailsFile);
    assert.equal(detailsList.length, 1);
    assert.equal(detailsList[0].summary, 'Details v1');
  } finally {
    await done();
  }
});

test('listRestorePoints generates plain-word summaries when omitted and ignores corrupt or temp files', async () => {
  const { dir, done } = await makeTemp();
  try {
    const projectFile = path.join(dir, 'My Project.anythingo');
    assert.deepEqual(await listRestorePoints(projectFile), []);

    await writeFile(projectFile, JSON.stringify({
      kind: 'project',
      name: 'Demo',
      workflows: [{ name: 'Flow 1', nodes: [], edges: [] }, { name: 'Flow 2', nodes: [], edges: [] }],
    }));
    await saveRestorePoint(projectFile);

    // Drop a corrupt snapshot and a .tmp file in .history
    const histDir = path.join(dir, '.history');
    await writeFile(path.join(histDir, 'My Project.anythingo.20261122T000000000Z-deadbe.json'), '{broken json');
    await writeFile(path.join(histDir, 'My Project.anythingo.20261122T000000000Z-111111.json.tmp'), '{}');

    const list = await listRestorePoints(projectFile);
    assert.equal(list.length, 1);
    assert.match(list[0].summary, /2 workflows/i);
  } finally {
    await done();
  }
});

test('restoreFromPoint snapshots current file first (100% reversible), validates snapshot JSON, and recovers corrupt target files', async () => {
  const { dir, done } = await makeTemp();
  try {
    const boardFile = path.join(dir, 'flows-board.json');
    await writeFile(boardFile, JSON.stringify({ version: 'v1', shots: { '1.1': { mark: 'OK' } } }, null, 2));
    const snapV1 = await saveRestorePoint(boardFile, { summary: 'Version 1' });

    await new Promise((r) => setTimeout(r, 15));
    await writeFile(boardFile, JSON.stringify({ version: 'v2', shots: { '1.1': { mark: 'REDO' } } }, null, 2));

    // Restore v1 using custom writeFn
    const written = [];
    const res = await restoreFromPoint(boardFile, snapV1.file, {
      writeFn: async (target, text) => {
        written.push(target);
        await writeFile(target, text, 'utf8');
      },
    });
    assert.equal(res.restored, true);
    assert.equal(written.length, 1);
    assert.ok(res.previousSnapshot?.file, 'current state was snapshotted before restore');
    assert.equal(JSON.parse(await readFile(boardFile, 'utf8')).version, 'v1');

    // Reversibility: restore back to the auto-saved pre-restore snapshot -> recovers v2!
    const undoRes = await restoreFromPoint(boardFile, res.previousSnapshot.file);
    assert.equal(undoRes.restored, true);
    assert.equal(JSON.parse(await readFile(boardFile, 'utf8')).version, 'v2');

    // Corrupt snapshot must NOT overwrite current file
    const corruptSnap = path.join(dir, '.history', 'flows-board.json.20261122T010101000Z-badbad.json');
    await writeFile(corruptSnap, 'NOT JSON {{{');
    await assert.rejects(() => restoreFromPoint(boardFile, corruptSnap), /not changed|could not be read/i);
    assert.equal(JSON.parse(await readFile(boardFile, 'utf8')).version, 'v2');

    // Path traversal snapshot outside historyDir must be blocked
    const outsideFile = path.join(dir, 'outside.json');
    await writeFile(outsideFile, JSON.stringify({ savedAt: new Date().toISOString(), data: { hacked: true } }));
    await assert.rejects(() => restoreFromPoint(boardFile, outsideFile), /history|inside/i);
    assert.equal(JSON.parse(await readFile(boardFile, 'utf8')).version, 'v2');

    // Recovery when targetFile itself is corrupt JSON still succeeds!
    await writeFile(boardFile, '{corrupted half-write');
    const recovered = await restoreFromPoint(boardFile, snapV1.file);
    assert.equal(recovered.restored, true);
    assert.equal(recovered.previousSnapshot, null);
    assert.equal(JSON.parse(await readFile(boardFile, 'utf8')).version, 'v1');
  } finally {
    await done();
  }
});

test('trashOrDelete routes through trashFn, blocks permanent delete unless explicitly allowed, and rejects UNC paths', async () => {
  const { dir, done } = await makeTemp();
  try {
    const f1 = path.join(dir, 'take-1.mp4');
    const f2 = path.join(dir, 'take-2.mp4');
    const f3 = path.join(dir, 'take-3.mp4');
    await writeFile(f1, 'v1');
    await writeFile(f2, 'v2');
    await writeFile(f3, 'v3');

    // Happy path: routed through trashFn
    const trashedPaths = [];
    const r1 = await trashOrDelete(f1, {
      trashFn: async (p) => { trashedPaths.push(p); await rm(p); },
    });
    assert.deepEqual(r1, { trashed: true, permanent: false, error: '' });
    assert.deepEqual(trashedPaths, [f1]);

    // Failure without fallback keeps file safe on disk
    const r2 = await trashOrDelete(f2, {
      trashFn: async () => { throw new Error('Recycle Bin unavailable'); },
      allowPermanentFallback: false,
    });
    assert.equal(r2.trashed, false);
    assert.equal(r2.permanent, false);
    assert.ok(r2.error.length > 0);
    assert.equal(await readFile(f2, 'utf8'), 'v2', 'file must stay safe when fallback is disallowed');

    // Failure with explicit allowPermanentFallback=true deletes permanently
    const r3 = await trashOrDelete(f3, {
      trashFn: async () => { throw new Error('Network drive has no Recycle Bin'); },
      allowPermanentFallback: true,
    });
    assert.deepEqual(r3, { trashed: false, permanent: true, error: '' });
    const remaining = await readdir(dir);
    assert.deepEqual(remaining, ['take-2.mp4']);

    // UNC path is rejected without touching anything
    let called = false;
    const unc = await trashOrDelete('\\\\server\\share\\file.mp4', {
      trashFn: async () => { called = true; },
      allowPermanentFallback: true,
    });
    assert.equal(unc.trashed, false);
    assert.equal(unc.permanent, false);
    assert.match(unc.error, /network/i);
    assert.equal(called, false);

    // Without trashFn: safe refusal by default, permanent delete only when explicitly allowed
    const noTrashSafe = await trashOrDelete(f2, { allowPermanentFallback: false });
    assert.equal(noTrashSafe.trashed, false);
    assert.equal(noTrashSafe.permanent, false);
    assert.equal(await readFile(f2, 'utf8'), 'v2');

    const noTrashPerm = await trashOrDelete(f2, { allowPermanentFallback: true });
    assert.deepEqual(noTrashPerm, { trashed: false, permanent: true, error: '' });
  } finally {
    await done();
  }
});

test('saveRestorePoint, listRestorePoints, and restoreFromPoint reject UNC paths, invalid JSON targets, and directory targets', async () => {
  const { dir, done } = await makeTemp();
  try {
    await assert.rejects(() => saveRestorePoint('\\\\server\\share\\board.json'), /network/i);
    await assert.rejects(() => listRestorePoints('\\\\server\\share\\board.json'), /network/i);
    await assert.rejects(() => restoreFromPoint('\\\\server\\share\\board.json', path.join(dir, 'a.json')), /network/i);

    const badJson = path.join(dir, 'corrupt.json');
    await writeFile(badJson, '{not valid json');
    await assert.rejects(() => saveRestorePoint(badJson), /valid JSON/i);

    const validFile = path.join(dir, 'ok.json');
    await writeFile(validFile, '{"a":1}');
    const snap = await saveRestorePoint(validFile);
    const subDir = path.join(dir, 'a-folder');
    await mkdir(subDir);
    await assert.rejects(() => restoreFromPoint(subDir, snap.file, { historyDir: path.join(dir, '.history') }), /not a folder/i);
  } finally {
    await done();
  }
});
