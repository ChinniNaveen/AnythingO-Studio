import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { TOOLS, checkChoice, driveRoots, findTool, needTool, searchRoots } = require('../electron/tool-paths.cjs');

// A pretend PC: a set of files and folders, Windows style.
const pc = (paths) => {
  const all = new Set();
  for (const p of paths) { const parts = p.split('\\'); for (let i = 1; i <= parts.length; i++) all.add(parts.slice(0, i).join('\\') + (i === 1 ? '\\' : '')); all.add(p); }
  return { exists: (f) => all.has(f) || all.has(f.replace(/\\$/, '')), list: (dir) => [...new Set(paths.filter((p) => p.startsWith(dir + '\\')).map((p) => p.slice(dir.length + 1).split('\\')[0]))] };
};

test('tools are found on any drive or in the user folders, not only on one PC', () => {
  const fs = pc(['E:\\Tools\\x', 'E:\\chatterbox\\Scripts\\python.exe', 'C:\\Users\\asha\\Downloads\\IndicF5\\venv\\Scripts\\python.exe', 'C:\\Users\\asha\\Downloads\\IndicF5\\model\\model.safetensors']);
  const roots = searchRoots({ home: 'C:\\Users\\asha', downloads: 'C:\\Users\\asha\\Downloads', drives: driveRoots(fs.exists, 'win32') });
  assert.deepEqual(roots, ['C:\\Users\\asha', 'C:\\Users\\asha\\Downloads', 'C:\\', 'E:\\']);
  assert.deepEqual(findTool('chatterbox-python', { roots, ...fs }), { id: 'chatterbox-python', path: 'E:\\chatterbox\\Scripts\\python.exe', from: 'found', problem: '' });
  assert.equal(findTool('indicf5', { roots, ...fs }).path, 'C:\\Users\\asha\\Downloads\\IndicF5');
  assert.equal(driveRoots(fs.exists, 'linux').length, 0);
});

test("Naveen's layout is still found, because his folder names are searched on every drive", () => {
  const fs = pc(['D:\\AI-Voice\\chatterbox\\Scripts\\python.exe', 'D:\\AI-Video\\index-tts\\checkpoints_2\\config.yaml',
    'D:\\VoiceStudio\\runtime\\project\\.venv\\Scripts\\python.exe', 'D:\\VoiceStudio\\models\\hub\\models--openbmb--VoxCPM2\\snapshots\\abc123\\config.json']);
  const roots = searchRoots({ home: 'C:\\Users\\navee', drives: driveRoots(fs.exists, 'win32') });
  assert.equal(needTool('chatterbox-python', { roots, ...fs }), 'D:\\AI-Voice\\chatterbox\\Scripts\\python.exe');
  assert.equal(needTool('indextts', { roots, ...fs }), 'D:\\AI-Video\\index-tts');
  assert.equal(needTool('voxcpm-model', { roots, ...fs }), 'D:\\VoiceStudio\\models\\hub\\models--openbmb--VoxCPM2\\snapshots\\abc123');
});

test('a folder only counts when the tool is really in it', () => {
  const fs = pc(['F:\\index-tts\\README.md', 'G:\\IndexTTS\\checkpoints_2\\config.yaml']);
  const roots = driveRoots(fs.exists, 'win32');
  assert.equal(findTool('indextts', { roots, ...fs }).path, 'G:\\IndexTTS');
});

test('a chosen tool wins; a chosen tool that is gone falls back to looking, and says so when nothing is found', () => {
  const fs = pc(['H:\\my\\cb\\python.exe', 'E:\\chatterbox\\Scripts\\python.exe']);
  const roots = driveRoots(fs.exists, 'win32');
  assert.deepEqual(findTool('chatterbox-python', { chosen: 'H:\\my\\cb\\python.exe', roots, ...fs }).from, 'chosen');
  assert.equal(findTool('chatterbox-python', { chosen: 'Z:\\gone\\python.exe', roots, ...fs }).path, 'E:\\chatterbox\\Scripts\\python.exe');
  const none = findTool('whisper-models', { chosen: 'Z:\\gone', roots, ...fs });
  assert.equal(none.path, '');
  assert.match(none.problem, /not found on this PC \(the one you chose is gone\)\. Choose its folder in Plugins > On this PC/);
  assert.throws(() => needTool('indextts', { roots: [], ...fs }), /IndexTTS2 was not found/);
});

test('a choice is checked before it is saved', () => {
  const fs = pc(['C:\\x\\python.exe', 'C:\\idx\\checkpoints_2\\config.yaml', 'C:\\snap\\v1\\a']);
  assert.equal(checkChoice('chatterbox-python', 'C:\\x\\python.exe', fs), 'C:\\x\\python.exe');
  assert.throws(() => checkChoice('chatterbox-python', 'C:\\x\\nothing.exe', fs), /python\.exe/);
  assert.throws(() => checkChoice('indextts', 'C:\\x', fs), /needs checkpoints_2\/config\.yaml/);
  assert.equal(checkChoice('voxcpm-model', 'C:\\snap', fs), 'C:\\snap');
  assert.throws(() => checkChoice('nope', 'C:\\x', fs), /Unknown tool/);
});

test("no shipped code points at one person's drive, folders or characters", () => {
  for (const file of ['electron/main.cjs', 'electron/listen.cjs', 'electron/film-scene.mjs', 'electron/tool-paths.cjs', 'electron/narrate.mjs', 'src/narration.mjs', 'src/NarrateScript.jsx']) {
    const code = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').split('\n').filter((line) => !/for example/.test(line)).join('\n');
    assert.doesNotMatch(code, /'D:\\\\|"D:\\\\|'D:\//, file);
    assert.doesNotMatch(code, /Surya|Last-Light-Project/, file);
  }
  assert.ok(TOOLS.every((t) => t.rel.every((r) => !/^[A-Z]:/.test(r))), 'tool folders are relative to a root');
});

test('Maya 2 and the Chatterbox model for narration are found by their usual folders, and the model folder must hold Maya 2', () => {
  const fs = pc(['D:\\AI-Voice\\maya2\\.venv\\Scripts\\python.exe', 'D:\\AI-Models\\Maya2-Native\\maya3_config.json', 'D:\\AI-Models\\Maya2-Native\\model.safetensors.index.json',
    'C:\\Users\\someone\\.cache\\huggingface\\hub\\models--ResembleAI--chatterbox\\snapshots\\abc\\s3gen.safetensors', 'E:\\Empty\\Maya2-Native\\README.md']);
  const roots = ['C:\\Users\\someone', 'D:\\'];
  assert.equal(findTool('maya2-python', { roots, ...fs }).path, 'D:\\AI-Voice\\maya2\\.venv\\Scripts\\python.exe');
  assert.equal(findTool('maya2-model', { roots, ...fs }).path, 'D:\\AI-Models\\Maya2-Native');
  assert.equal(findTool('chatterbox-model', { roots, ...fs }).path, 'C:\\Users\\someone\\.cache\\huggingface\\hub\\models--ResembleAI--chatterbox\\snapshots\\abc');
  assert.throws(() => checkChoice('maya2-model', 'E:\\Empty\\Maya2-Native', fs), /needs maya3_config\.json/);
  assert.match(findTool('maya2-python', { roots: ['F:\\'], ...fs }).problem, /Maya 2 Python was not found/);
});

test('the stems Python for Song (Demucs and basic-pitch) is found in its usual folders', () => {
  const fs = pc(['D:\\AI-Video\\tools\\idea-pack-venv\\Scripts\\python.exe']);
  assert.equal(findTool('stems-python', { roots: ['C:\\Users\\someone', 'D:\\'], ...fs }).path, 'D:\\AI-Video\\tools\\idea-pack-venv\\Scripts\\python.exe');
  assert.match(findTool('stems-python', { roots: ['C:\\'], ...pc([]) }).problem, /Demucs and basic-pitch Python was not found/);
});
