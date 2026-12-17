// #239: ComfyUI's output is kept in a log, a start that fails says why from it, and a busy graphics card (another
// ComfyUI, as on 18 Nov 2026: port 8189 from the same folder, 11.6 of 12 GB) is said before Studio starts into a failure.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { busyCard, comfyProcesses, startFailReason } from '../src/comfy-reason.mjs';
const { createStudio } = createRequire(import.meta.url)('../electron/studio.cjs');

test('the reason in the log\'s last lines: graphics memory, a locked database, a port in use, a Python error', () => {
  assert.match(startFailReason('Loading...\ntorch.OutOfMemoryError: CUDA out of memory. Tried to allocate 20.00 MiB'), /^ComfyUI ran out of graphics memory while starting/);
  assert.match(startFailReason('sqlite3.OperationalError: database is locked'), /comfyui\.db\) is locked, so another ComfyUI from the same folder is running/);
  assert.match(startFailReason('OSError: [Errno 10048] error while attempting to bind on address (\'127.0.0.1\', 8188): only one usage of each socket address'), /port 8188 is already in use/);
  assert.match(startFailReason('OSError: [Errno 98] Address already in use'), /^ComfyUI's port is already in use/);
  assert.match(startFailReason('Traceback (most recent call last):\n  File "main.py"\nModuleNotFoundError: No module named \'comfy_aimdo\''), /missing the Python package "comfy_aimdo"/);
  assert.equal(startFailReason('Traceback (most recent call last):\n  File "x.py", line 3\nValueError: bad value'), 'ComfyUI stopped with a Python error: ValueError: bad value');
  assert.equal(startFailReason('Starting server\nTo see the GUI go to: http://127.0.0.1:8188'), '', 'nothing wrong in it');
  assert.equal(startFailReason(''), '');
});

const portable = 'D:\\AI-Video\\ComfyUI_windows_portable';
const tool = { url: 'http://127.0.0.1:8188/', command: `${portable}\\python_embeded\\python.exe`, args: `-s "${portable}\\ComfyUI\\main.py" --windows-standalone-build` };
test('a second ComfyUI on another port is found with its process and port; one from the same folder says comfyui.db', () => {
  const other = { pid: 4321, name: 'python', command: `"${portable}\\python_embeded\\python.exe" -s ${portable}\\ComfyUI\\main.py --windows-standalone-build --port 8189` };
  assert.deepEqual(comfyProcesses([other, { pid: 1, name: 'python', command: 'python leftover.py' }]).map((p) => [p.pid, p.port]), [[4321, 8189]]);
  const said = busyCard({ gpu: { totalGb: 12, usedGb: 11.6 }, processes: [other], tool });
  assert.equal(said, 'Your graphics card is busy with another ComfyUI (port 8189, process 4321, 11.6 of 12 GB of graphics memory in use). Let it finish first. It runs from the same ComfyUI folder, so it also holds ComfyUI\\user\\comfyui.db, and a second one from that folder fails. Studio\'s films need ComfyUI on port 8188.');
  const elsewhere = busyCard({ processes: [{ pid: 9, command: 'python D:\\Other\\ComfyUI\\main.py --port 8190' }], tool });
  assert.match(elsewhere, /^Your graphics card is busy with another ComfyUI \(port 8190, process 9\)\. Let it finish first\. Studio's films/);
  assert.doesNotMatch(elsewhere, /same ComfyUI folder/);
});

test('a full graphics card with no ComfyUI says so; a free one, or Studio\'s own port, starts as usual', () => {
  assert.match(busyCard({ gpu: { totalGb: 12, usedGb: 10 }, processes: [], tool }), /^Your graphics card is busy: 10 of 12 GB of graphics memory in use by another program/);
  assert.equal(busyCard({ gpu: { totalGb: 12, usedGb: 2 }, processes: [], tool }), '');
  assert.equal(busyCard({ gpu: null, processes: [{ pid: 3, command: 'python ComfyUI\\main.py' }], tool }), '', 'one on 8188 is the one Studio uses');
  // Another install on another port, with the card mostly free, can run beside it.
  assert.equal(busyCard({ gpu: { totalGb: 12, usedGb: 3 }, processes: [{ pid: 9, command: 'python D:\\Other\\ComfyUI\\main.py --port 8190' }], tool }), '');
  assert.equal(startFailReason('Using database at C:\\ComfyUI\\user\\comfyui.db'), '', 'naming the database is not a lock');
});

const node = process.execPath;
const script = async (dir, body) => { const file = join(dir, 'tool.mjs'); await writeFile(file, body); return file; };
const settled = async (studio, id) => { for (let i = 0; i < 200; i += 1) { const t = (await studio.status()).tools.find((x) => x.id === id); if (!t.started) return t; await new Promise((r) => setTimeout(r, 20)); } throw new Error('the tool never stopped'); };

test('a tool\'s output goes to its log, a start that fails says why from it, and the run before is kept', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-log-'));
  const file = await script(dir, "console.log('Loading models'); console.error('torch.OutOfMemoryError: CUDA out of memory.'); process.exit(1);");
  const studio = createStudio(dir, { logDir: join(dir, 'logs'), reason: startFailReason });
  studio.save({ tools: [{ id: 'comfy', name: 'ComfyUI', url: 'http://127.0.0.1:9/', command: node, args: `"${file}"` }] });
  await studio.start('comfy');
  let t = await settled(studio, 'comfy');
  assert.match(t.problem, /^ComfyUI ran out of graphics memory while starting/);
  assert.equal(t.log, join(dir, 'logs', 'comfy.log'));
  const text = await readFile(t.log, 'utf8');
  assert.match(text, /^AnythingO Studio started ComfyUI at /);
  assert.match(text, /Loading models/);
  assert.match(text, /CUDA out of memory/);
  // The next start keeps the last run as comfy.1.log.
  await writeFile(file, "console.log('second run'); process.exit(3);");
  await studio.start('comfy');
  t = await settled(studio, 'comfy');
  assert.match(t.problem, /stopped with error code 3\. .*open its log/, 'no reason in the log: the code, and where to look');
  assert.match(await readFile(join(dir, 'logs', 'comfy.1.log'), 'utf8'), /CUDA out of memory/);
  assert.match(await readFile(join(dir, 'logs', 'comfy.log'), 'utf8'), /second run/);
});

test('a crash after a long run is read from its own last lines, not the start of the log', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-late-'));
  // A harmless startup traceback, then lots of output, then the real failure.
  const file = await script(dir, "console.log('Traceback (most recent call last):'); console.log(\"ModuleNotFoundError: No module named 'some_node'\"); for (let i = 0; i < 3000; i += 1) console.log('progress ' + 'x'.repeat(100)); console.error('torch.OutOfMemoryError: CUDA out of memory.'); process.exit(1);");
  const studio = createStudio(dir, { logDir: join(dir, 'logs'), reason: startFailReason });
  studio.save({ tools: [{ id: 'comfy', name: 'ComfyUI', url: 'http://127.0.0.1:9/', command: node, args: `"${file}"` }] });
  await studio.start('comfy');
  const t = await settled(studio, 'comfy');
  assert.match(t.problem, /ran out of graphics memory/);
});

test('a busy graphics card is said instead of starting, and nothing is started', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-busy-'));
  const file = await script(dir, "require('fs').writeFileSync(process.argv[2], 'ran')");
  const ran = join(dir, 'ran.txt');
  const busy = 'Your graphics card is busy with another ComfyUI (port 8189, process 4321). Let it finish first.';
  const studio = createStudio(dir, { logDir: join(dir, 'logs'), preflight: async () => busy });
  studio.save({ tools: [{ id: 'comfy', name: 'ComfyUI', url: 'http://127.0.0.1:9/', command: node, args: `"${file}" "${ran}"` }] });
  await assert.rejects(studio.start('comfy'), (e) => e.message === busy);
  const t = (await studio.status()).tools[0];
  assert.deepEqual([t.started, t.problem], [false, busy]);
  assert.equal(existsSync(ran), false);
  // A check that itself fails never stops the start.
  const lenient = createStudio(dir, { preflight: async () => { throw new Error('no nvidia-smi'); } });
  await lenient.start('comfy');
  await settled(lenient, 'comfy');
});

// 18 Nov 2026: the update's install waits only for a ComfyUI that Studio started, so Studio says which programs it started.
test('startedUrls lists only the tools whose program Studio started and is still running', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'started-'));
  const file = await script(dir, 'setTimeout(() => {}, 4000)');
  const studio = createStudio(dir, {});
  studio.save({ tools: [{ id: 'comfy', name: 'ComfyUI', url: 'http://127.0.0.1:9/', command: node, args: `"${file}"` }, { id: 'other', name: 'Other', url: 'http://127.0.0.1:10/' }] });
  assert.deepEqual(studio.startedUrls(), [], 'nothing started yet (a ComfyUI started by hand is not listed)');
  await studio.start('comfy');
  assert.deepEqual(studio.startedUrls(), ['http://127.0.0.1:9/']);
  studio.stop();
  assert.deepEqual(studio.startedUrls(), []);
});
