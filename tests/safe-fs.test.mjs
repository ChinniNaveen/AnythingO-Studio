// Phase 1 core filesystem foundation (electron/safe-fs.mjs): atomic writes, Windows rename retry & EXDEV fallback,
// backup recovery on corrupt JSON, reserved-name sanitization, realpath/UNC/cross-drive jail checks, disk-space pre-checks,
// FFmpeg apostrophe path escaping, and safe shell-open classification.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SAFE_OPEN_EXTENSIONS,
  atomicWrite,
  backupPathOf,
  classifyOpenTarget,
  escapeFfmpegConcatPath,
  escapeFfmpegFilterPath,
  isInsideReal,
  isUncPath,
  readJsonSafe,
  requireDiskSpace,
  safeFilename,
  safeRename,
  withFileQueue,
} from '../electron/safe-fs.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const FFMPEG = path.join(root, 'node_modules', 'ffmpeg-static', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
const hasFfmpeg = existsSync(FFMPEG);

const tempDir = (prefix = 'safe-fs-') => mkdtemp(path.join(tmpdir(), prefix));

test('atomicWrite creates parent folders, leaves no temp files, and creates .prev only on overwrite', async (t) => {
  const dir = await tempDir();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'nested', 'state.json');

  await atomicWrite(file, JSON.stringify({ v: 1 }), { backup: true });
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { v: 1 });
  assert.equal(existsSync(backupPathOf(file)), false, 'first write creates no .prev backup');

  await atomicWrite(file, JSON.stringify({ v: 2 }), { backup: true });
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { v: 2 });
  assert.deepEqual(JSON.parse(await readFile(backupPathOf(file), 'utf8')), { v: 1 }, 'previous copy kept in .prev.json');
  assert.deepEqual((await readdir(path.dirname(file))).sort(), ['state.json', 'state.prev.json']);
});

test('atomicWrite serializes concurrent writes per path and withFileQueue is re-entrant without deadlock', async (t) => {
  const dir = await tempDir();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'concurrent.json');

  await Promise.all(Array.from({ length: 25 }, (_, i) => atomicWrite(file, JSON.stringify({ step: i }), { backup: true })));
  const final = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(final.step, 24);
  const entries = await readdir(dir);
  assert.ok(!entries.some((name) => name.endsWith('.tmp')), 'no temp files left behind');

  // Re-entrant nested atomicWrite inside withFileQueue must not deadlock.
  const order = [];
  await Promise.all([
    withFileQueue(file, async () => {
      order.push('a-start');
      await new Promise((r) => setTimeout(r, 20));
      await atomicWrite(file, JSON.stringify({ who: 'a' }));
      order.push('a-end');
    }),
    withFileQueue(file, async () => {
      order.push('b-start');
      await atomicWrite(file, JSON.stringify({ who: 'b' }));
      order.push('b-end');
    }),
  ]);
  assert.deepEqual(order, ['a-start', 'a-end', 'b-start', 'b-end']);
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { who: 'b' });
});

test('safeRename retries Windows transient locks (EBUSY/EPERM/EACCES) and falls back on EXDEV', async (t) => {
  const dir = await tempDir();
  t.after(() => rm(dir, { recursive: true, force: true }));

  const a = path.join(dir, 'a.txt');
  const b = path.join(dir, 'b.txt');
  await writeFile(a, 'retry-ok');
  let tries = 0;
  const realOps = await import('node:fs/promises');
  await safeRename(a, b, {
    retries: 5,
    baseDelayMs: 5,
    ops: {
      ...realOps,
      rename: async (from, to) => {
        tries += 1;
        if (tries <= 3) {
          const code = ['EBUSY', 'EPERM', 'EACCES'][tries - 1];
          throw Object.assign(new Error(code), { code });
        }
        return realOps.rename(from, to);
      },
    },
  });
  assert.equal(tries, 4);
  assert.equal(await readFile(b, 'utf8'), 'retry-ok');
  assert.equal(existsSync(a), false);

  // EXDEV fallback: copy to destination temp + rename + unlink source.
  const src = path.join(dir, 'cross-src.bin');
  const dst = path.join(dir, 'cross-dst.bin');
  await writeFile(src, 'cross-drive-payload');
  let exdevSeen = false;
  await safeRename(src, dst, {
    baseDelayMs: 5,
    ops: {
      ...realOps,
      rename: async (from, to) => {
        if (from === src) {
          exdevSeen = true;
          throw Object.assign(new Error('cross-device link not permitted'), { code: 'EXDEV' });
        }
        return realOps.rename(from, to);
      },
    },
  });
  assert.equal(exdevSeen, true);
  assert.equal(await readFile(dst, 'utf8'), 'cross-drive-payload');
  assert.equal(existsSync(src), false, 'source removed after EXDEV copy');
  assert.ok(!(await readdir(dir)).some((f) => f.includes('.exdev.tmp')), 'no temp file left after EXDEV');
});

test('readJsonSafe distinguishes ENOENT from corrupt JSON, recovers from .prev, and preserves .corrupt-<ts>', async (t) => {
  const dir = await tempDir();
  t.after(() => rm(dir, { recursive: true, force: true }));

  // 1. Missing file (ENOENT) -> returns fallback with no error and no corrupt copy.
  const missingFile = path.join(dir, 'missing.json');
  const missing = await readJsonSafe(missingFile, { fallback: { items: [] } });
  assert.deepEqual(missing.data, { items: [] });
  assert.equal(missing.recoveredFromBackup, false);
  assert.equal(missing.corruptPath, '');
  assert.equal(missing.error, null);
  assert.equal(missing.missing, true);

  // 2. Corrupt primary WITH valid .prev.json -> recovers backup, preserves corrupt file, heals primary.
  const file = path.join(dir, 'data.json');
  await atomicWrite(file, JSON.stringify({ items: ['keep-me'] }), { backup: true });
  await atomicWrite(file, JSON.stringify({ items: ['v2'] }), { backup: true });
  // Simulate corruption of primary while .prev.json holds v1.
  await writeFile(file, '{ truncated json');
  const recovered = await readJsonSafe(file, { fallback: { items: [] }, backup: true });
  assert.equal(recovered.recoveredFromBackup, true);
  assert.deepEqual(recovered.data, { items: ['keep-me'] });
  assert.equal(recovered.error, null);
  assert.match(path.basename(recovered.corruptPath), /^data\.json\.corrupt-/);
  assert.equal(await readFile(recovered.corruptPath, 'utf8'), '{ truncated json');
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { items: ['keep-me'] }, 'primary healed from backup');

  // 3. Corrupt primary WITHOUT any valid backup -> preserves corrupt file and reports error (never wipes silently).
  const lone = path.join(dir, 'lone.json');
  await writeFile(lone, 'not-valid-json{{{');
  const broken = await readJsonSafe(lone, { fallback: { items: [] }, backup: true });
  assert.equal(broken.recoveredFromBackup, false);
  assert.ok(broken.error instanceof Error);
  assert.match(path.basename(broken.corruptPath), /^lone\.json\.corrupt-/);
  assert.equal(await readFile(broken.corruptPath, 'utf8'), 'not-valid-json{{{');
  assert.deepEqual(broken.data, { items: [] });
});

test('safeFilename strips illegal chars, blocks all Windows reserved device names, trims dots/spaces, and caps length', () => {
  assert.equal(safeFilename('Scene 5: pictures', 'fallback'), 'Scene 5 pictures');
  assert.equal(safeFilename('  ...hello...  ', 'fallback'), 'hello');
  assert.equal(safeFilename('...', 'fallback'), 'fallback');
  assert.equal(safeFilename('', 'fallback'), 'fallback');
  assert.equal(safeFilename('a<b>c:d"e/f\\g|h?i*j\x01k', 'fallback'), 'a b c d e f g h i j k');

  for (const reserved of ['CON', 'con', 'PRN', 'AUX', 'NUL', 'COM0', 'COM1', 'COM9', 'LPT0', 'LPT1', 'LPT9']) {
    const out = safeFilename(reserved, 'fallback');
    assert.notEqual(out.toLowerCase(), reserved.toLowerCase(), `${reserved} must be neutralized`);
    const withExt = safeFilename(`${reserved}.mp4`, 'fallback');
    assert.ok(!/^(con|prn|aux|nul|com[0-9]|lpt[0-9])\./i.test(withExt), `${reserved}.mp4 must be neutralized`);
    assert.ok(withExt.endsWith('.mp4'), `${reserved}.mp4 keeps extension`);
  }

  const long = safeFilename('x'.repeat(200), 'fallback', 40);
  assert.ok(long.length <= 40);
  const longDot = safeFilename('a'.repeat(38) + '...b', 'fallback', 40);
  assert.ok(!longDot.endsWith('.'), 'truncating never leaves a trailing dot');
});

test('isInsideReal blocks traversal, sibling prefixes, Windows cross-drive bypasses, UNC paths, and symlink escapes', async (t) => {
  const dir = await tempDir();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const jail = path.join(dir, 'jail');
  const sibling = path.join(dir, 'jail2');
  const outside = path.join(dir, 'outside');
  await mkdir(jail, { recursive: true });
  await mkdir(sibling, { recursive: true });
  await mkdir(outside, { recursive: true });
  const insideFile = path.join(jail, 'sub', 'clip.mp4');
  await mkdir(path.dirname(insideFile), { recursive: true });
  await writeFile(insideFile, 'ok');
  await writeFile(path.join(outside, 'secret.txt'), 'secret');

  assert.equal(await isInsideReal(jail, insideFile), true);
  assert.equal(await isInsideReal(jail, path.join(jail, 'future', 'new.json')), true, 'nonexistent child inside jail');
  assert.equal(await isInsideReal(jail, jail), false, 'equal rejected by default');
  assert.equal(await isInsideReal(jail, jail, { allowEqual: true }), true, 'equal allowed when opted in');
  assert.equal(await isInsideReal(jail, path.join(jail, '..', 'outside', 'secret.txt')), false);
  assert.equal(await isInsideReal(jail, path.join(sibling, 'x.mp4')), false, 'sibling prefix blocked');
  assert.equal(await isInsideReal(jail, '\\\\evil-server\\share\\file.png'), false, 'UNC blocked');
  assert.equal(await isInsideReal(jail, '//evil-server/share/file.png'), false, 'forward-slash UNC blocked');
  assert.equal(await isInsideReal(jail, '\\/evil-server\\share\\file.png'), false, 'mixed-slash UNC blocked');
  assert.equal(await isInsideReal(jail, '/\\evil-server/share/file.png'), false, 'mixed-slash UNC blocked');
  assert.equal(await isInsideReal(jail, '\\\\?\\UNC\\evil-server\\share\\file.png'), false, 'extended UNC blocked');
  assert.equal(isUncPath('\\\\host\\share\\a'), true);
  assert.equal(isUncPath('//host/share/a'), true);
  assert.equal(isUncPath('\\/host\\share\\a'), true);
  assert.equal(isUncPath('/\\host/share/a'), true);
  assert.equal(isUncPath('\\\\?\\UNC\\host\\share\\a'), true);
  assert.equal(isUncPath('\\\\.\\pipe\\foo'), true);
  assert.equal(isUncPath('\\\\?\\C:\\Studio\\a'), false);
  assert.equal(isUncPath('D:\\Studio\\a'), false);

  if (process.platform === 'win32') {
    const otherDrive = jail[0].toUpperCase() === 'C' ? 'D:\\elsewhere\\file.mp4' : 'C:\\elsewhere\\file.mp4';
    assert.equal(await isInsideReal(jail, otherDrive), false, 'Windows cross-drive jail bypass blocked');
    assert.equal(await isInsideReal(jail.toLowerCase(), insideFile.toUpperCase()), true, 'Windows case differences match');
  }

  // Real directory junction (works without admin rights on Windows) or symlink on POSIX.
  const linkPath = path.join(jail, 'escape-link');
  await symlink(outside, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(await isInsideReal(jail, path.join(linkPath, 'secret.txt')), false, 'symlink/junction escape blocked');
  assert.equal(await isInsideReal(jail, path.join(linkPath, 'nonexistent.txt')), false, 'nonexistent file under escaping symlink blocked');
});

test('requireDiskSpace passes when space is available and fails fast with a plain ENOSPC error when low', async (t) => {
  const dir = await tempDir();
  t.after(() => rm(dir, { recursive: true, force: true }));

  const ok = await requireDiskSpace(path.join(dir, 'not-yet-created', 'sub'), 1024, { label: 'saving a clip' });
  assert.equal(ok.ok, true);

  await assert.rejects(
    requireDiskSpace(dir, 500 * 1024 * 1024, {
      label: 'exporting the film',
      statfsFn: async () => ({ bavail: 1000, bsize: 4096 }), // ~4 MB free
    }),
    (err) => err.code === 'ENOSPC' && /Not enough free disk space/.test(err.message) && /exporting the film/.test(err.message),
  );
});

test('escapeFfmpegFilterPath and escapeFfmpegConcatPath handle Windows paths with apostrophes on real ffmpeg', async (t) => {
  assert.equal(escapeFfmpegFilterPath('C:\\Windows\\Fonts\\arial.ttf'), "'C\\:/Windows/Fonts/arial.ttf'");
  assert.ok(escapeFfmpegFilterPath("C:\\Users\\O'Brien\\note's.txt").includes("'\\\\\\''"));
  assert.ok(escapeFfmpegConcatPath("D:\\O'Brien\\clip'1.mp4").includes("'\\''"));

  if (!hasFfmpeg) return t.skip('no bundled ffmpeg');
  // Some ffmpeg builds (the Linux ffmpeg-static) have no drawtext filter; Studio's Windows build has it.
  if (!/ drawtext /.test(execFileSync(FFMPEG, ['-hide_banner', '-filters'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))) return t.skip('this ffmpeg has no drawtext filter');
  const dir = await tempDir("ff-o'brien-");
  t.after(() => rm(dir, { recursive: true, force: true }));
  const txt = path.join(dir, "title's.txt");
  const font = path.join(dir, "font's.ttf");
  const clip = path.join(dir, "clip'1.mp4");
  const joined = path.join(dir, "joined'1.mp4");
  const list = path.join(dir, "list'1.txt");
  const png = path.join(dir, "frame'1.png");
  await writeFile(txt, 'Hello');
  await copyFile(path.join(root, 'src', 'fonts', 'Inter-SemiBold.ttf'), font);

  execFileSync(FFMPEG, [
    '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=160x90:r=10:d=1',
    '-vf', `drawtext=fontfile=${escapeFfmpegFilterPath(font)}:textfile=${escapeFfmpegFilterPath(txt)}:fontsize=20:fontcolor=white`,
    '-frames:v', '1', png,
  ]);
  assert.ok((await stat(png)).size > 0);

  execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=160x90:r=10:d=1', '-c:v', 'libx264', clip]);
  await writeFile(list, `file ${escapeFfmpegConcatPath(clip)}\n`);
  execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', joined]);
  assert.ok((await stat(joined)).size > 0);
});

test('classifyOpenTarget allows safe media/folders, reveals executables/unknowns, and rejects UNC', async (t) => {
  const dir = await tempDir();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const pic = path.join(dir, 'shot.png');
  const exe = path.join(dir, 'evil.exe');
  const bat = path.join(dir, 'script.bat');
  const weird = path.join(dir, 'mystery.xyz');
  for (const f of [pic, exe, bat, weird]) await writeFile(f, 'x');

  assert.equal(SAFE_OPEN_EXTENSIONS.has('.png'), true);
  assert.equal(SAFE_OPEN_EXTENSIONS.has('.exe'), false);
  assert.equal(SAFE_OPEN_EXTENSIONS.has('.bat'), false);
  assert.equal(SAFE_OPEN_EXTENSIONS.has('.ps1'), false);

  assert.equal((await classifyOpenTarget(dir)).action, 'open');
  assert.equal((await classifyOpenTarget(pic)).action, 'open');
  assert.equal((await classifyOpenTarget(exe)).action, 'reveal');
  assert.equal((await classifyOpenTarget(bat)).action, 'reveal');
  assert.equal((await classifyOpenTarget(weird)).action, 'reveal');
  assert.equal((await classifyOpenTarget('\\\\evil-host\\share\\shot.png')).action, 'reject');
  assert.equal((await classifyOpenTarget('relative/shot.png')).action, 'reject');
});
