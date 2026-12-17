// #170 (+ #50 part 1): before a video run Studio says whether there is enough free memory, names the big programs to close
// (never closing anything itself), warns when the page-file drive is nearly full, and shows the graphics card.
import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryCheck, parseGpu, pcLine, RAM_MIN_GB, PAGE_DRIVE_MIN_GB } from '../src/pc-check.mjs';

const GB = 1024 ** 3;
// The 14 Nov 2026 measurement: ComfyUI 20.2 GB, a leftover Python script 9.8 GB, about 10 Claude windows, Chrome.
const processes = [
  { pid: 10, name: 'python', command: 'D:\\ComfyUI\\python_embeded\\python.exe -s ComfyUI\\main.py --windows-standalone-build', bytes: 20.2 * GB },
  { pid: 11, name: 'python', command: 'python C:\\tests\\leftover_script.py', bytes: 9.8 * GB },
  ...Array.from({ length: 10 }, (_, i) => ({ pid: 20 + i, name: 'claude', bytes: 0.45 * GB })),
  { pid: 40, name: 'chrome', bytes: 1.2 * GB }, { pid: 41, name: 'chrome', bytes: 0.6 * GB },
  { pid: 50, name: 'ollama', bytes: 5 * GB },
  { pid: 60, name: 'AnythingO Studio', bytes: 0.9 * GB },
  { pid: 61, name: 'electron', bytes: 0.7 * GB },
  { pid: 70, name: 'SnippingTool', bytes: 0.3 * GB },
  { pid: 71, name: 'explorer', bytes: 0.2 * GB },
  { pid: 72, name: 'Discord', bytes: 0.25 * GB },
];
const base = { totalBytes: 32 * GB, freeBytes: 0.5 * GB, processes, ownPids: [60, 61], pageFile: { drive: 'C:', usedMb: 37 * 1024, allocatedMb: 40 * 1024 }, pageDriveFreeBytes: 1.8 * GB };

test('too little free memory: names the top 5 programs to close, leaves ComfyUI, Ollama and Studio off, and asks before starting', () => {
  const got = memoryCheck(base);
  assert.equal(got.ok, false);
  assert.equal(got.ask, true);
  assert.deepEqual(got.close.map((p) => p.name), ['python', 'claude', 'chrome', 'SnippingTool', 'Discord']);
  assert.equal(got.close[1].count, 10);
  assert.ok(Math.abs(got.close[1].gb - 4.5) < 0.05);
  assert.ok(!got.close.some((p) => /comfy|ollama|anythingo|electron/i.test(`${p.name} ${p.command || ''}`)));
  assert.ok(got.freeableGb > 16 && got.freeableGb < 17);
  assert.match(got.line, /Close these to free about 16\.\d GB/);
  assert.match(got.line, /claude \(10\)/);
  assert.match(got.warnings.join(' '), /C: has 1\.8 GB free.*page file/);
});

test('a ComfyUI started from any folder (python main.py) is never on the close list', () => {
  const got = memoryCheck({ ...base, processes: [{ pid: 1, name: 'python', command: '"D:\\ai\\venv\\python.exe" "D:\\ai\\main.py" --port 8188', bytes: 20 * GB }, { pid: 2, name: 'python', command: 'python D:\\tools\\mainpage.py', bytes: 2 * GB }] });
  assert.deepEqual(got.close.map((p) => [p.name, p.gb]), [['python', 2]]);
});

test('enough free memory says OK; the limit is a setting', () => {
  const plenty = memoryCheck({ ...base, freeBytes: 20 * GB, pageDriveFreeBytes: 100 * GB });
  assert.equal(plenty.ok, true); assert.equal(plenty.ask, false);
  assert.match(plenty.line, /^OK: 20\.0 GB free of 32 GB/);
  assert.deepEqual(plenty.warnings, []);
  assert.equal(RAM_MIN_GB, 14); assert.equal(PAGE_DRIVE_MIN_GB, 15);
  assert.equal(memoryCheck({ ...base, freeBytes: 20 * GB, minFreeGb: 24 }).ask, true);
  assert.equal(memoryCheck({ ...base, freeBytes: 10 * GB, minFreeGb: 8 }).ask, false);
});

test('a page-file drive under 15 GB free is a warning even when memory is fine; no page file, no warning', () => {
  const got = memoryCheck({ ...base, freeBytes: 20 * GB, pageDriveFreeBytes: 12 * GB });
  assert.equal(got.ok, true);
  assert.match(got.warnings[0], /C: has 12\.0 GB free/);
  assert.deepEqual(memoryCheck({ ...base, freeBytes: 20 * GB, pageFile: null, pageDriveFreeBytes: null }).warnings, []);
});

test('the graphics card is read from nvidia-smi and shown with the RAM', () => {
  assert.deepEqual(parseGpu('NVIDIA GeForce RTX 4070, 12282, 1024\n'), { name: 'NVIDIA GeForce RTX 4070', totalGb: 12, usedGb: 1 });
  assert.deepEqual(parseGpu('NVIDIA GeForce RTX 3060 Ti, 8192, 0'), { name: 'NVIDIA GeForce RTX 3060 Ti', totalGb: 8, usedGb: 0 });
  assert.equal(parseGpu(''), null);
  assert.equal(parseGpu('garbage'), null);
  assert.equal(pcLine({ gpu: { name: 'NVIDIA GeForce RTX 4070', totalGb: 12 }, totalBytes: 32 * GB }), 'This PC: NVIDIA GeForce RTX 4070 with 12 GB of graphics memory, and 32 GB of RAM.');
  assert.equal(pcLine({ gpu: null, totalBytes: 16 * GB }), "This PC: 16 GB of RAM. No graphics card could be read, so no model is hidden. If the models on this PC don't start, use the online models.");
});
