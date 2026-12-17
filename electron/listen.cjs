// The microphone button: turns a short recording into words with Faster-Whisper on this PC.
// Flows looks for a Python that has faster_whisper and a downloaded Faster-Whisper model,
// starts pipeline/listen.py once, and keeps it running so the model loads only once.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const list = (p) => { try { return fs.readdirSync(p); } catch { return []; } };

/** Pythons to try, best first. A venv's python.exe has its packages in ..\Lib\site-packages. */
function pythonCandidates({ appData = process.env.APPDATA || '', home = os.homedir(), extra = [] } = {}) {
  return [
    ...extra,
    path.join(appData, 'VoiceStudio', 'runtime', 'project', '.venv', 'Scripts', 'python.exe'),
    path.join(home, '.venv', 'Scripts', 'python.exe'),
  ];
}

/** True when this python.exe has faster_whisper next to it. */
function hasFasterWhisper(python) {
  if (!isFile(python)) return false;
  const root = path.dirname(path.dirname(python)); // ...\Scripts\python.exe → venv root
  return [path.join(root, 'Lib', 'site-packages', 'faster_whisper'), path.join(path.dirname(python), 'Lib', 'site-packages', 'faster_whisper')].some(isDir);
}

/** Folders that hold a Faster-Whisper model (model.bin), biggest model first. */
function modelCandidates({ home = os.homedir(), roots = [] } = {}) {
  const found = [];
  const hubs = [path.join(home, '.cache', 'huggingface', 'hub'), ...roots.flatMap((r) => list(r).map((d) => path.join(r, d)))];
  for (const hub of hubs) {
    for (const repo of list(hub).filter((d) => /^models--.*faster-whisper/i.test(d))) {
      for (const rev of list(path.join(hub, repo, 'snapshots'))) {
        const folder = path.join(hub, repo, 'snapshots', rev);
        if (isFile(path.join(folder, 'model.bin'))) found.push(folder);
      }
    }
  }
  const rank = (f) => (/large/i.test(f) ? 0 : /medium/i.test(f) ? 1 : /small/i.test(f) ? 2 : 3);
  return [...new Set(found)].sort((a, b) => rank(a) - rank(b));
}

const NOT_READY = 'Talking needs Faster-Whisper on this PC, and AnythingO Studio could not find it (you can choose it in Plugins > On this PC > Tools on this PC). You can still talk: click in the box and press Windows key + H.';

/** { python, model } when talking can work here, otherwise { problem }. */
function findListener(options = {}) {
  const python = pythonCandidates(options).find(hasFasterWhisper);
  const model = modelCandidates(options)[0];
  if (!python || !model) return { problem: NOT_READY };
  return { python, model };
}

function createListener({ script, find = findListener, spawnImpl = spawn, tempDir = os.tmpdir() } = {}) {
  let child = null;
  let ready = null; // promise that resolves when the model is loaded
  const waiting = [];
  let buffer = '';
  function start() {
    const where = find();
    if (where.problem) throw new Error(where.problem);
    child = spawnImpl(where.python, ['-u', script, where.model, 'cpu'], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    ready = new Promise((resolve, reject) => {
      const fail = (message) => { child = null; reject(new Error(message)); while (waiting.length) waiting.shift().reject(new Error(message)); };
      child.on('error', () => fail('Could not start the speech helper. ' + NOT_READY));
      child.on('exit', () => fail('The speech helper stopped. Press the microphone again.'));
      child.stdout.on('data', (data) => {
        buffer += data.toString('utf8');
        let at;
        while ((at = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, at).trim(); buffer = buffer.slice(at + 1);
          let message; try { message = JSON.parse(line); } catch { continue; }
          if (message.ready) resolve();
          else if (message.error && !waiting.length) fail(message.error);
          else if (waiting.length) { const job = waiting.shift(); if (message.error) job.reject(new Error(message.error)); else job.resolve(message.text || ''); }
        }
      });
    });
    ready.catch(() => {});
  }
  /** Words heard in this WAV recording (a Uint8Array). */
  async function hear(wav) {
    if (!(wav instanceof Uint8Array) || wav.length < 44 || wav.length > 20_000_000) throw new Error('That recording could not be read.');
    if (!child) start();
    await ready;
    const file = path.join(tempDir, `flows-listen-${process.pid}-${Date.now()}.wav`);
    await fs.promises.writeFile(file, wav);
    try {
      return await new Promise((resolve, reject) => { waiting.push({ resolve, reject }); child.stdin.write(`${file}\n`); });
    } finally { fs.promises.unlink(file).catch(() => {}); }
  }
  const status = () => { const where = find(); return where.problem ? { ready: false, problem: where.problem } : { ready: true }; };
  const stop = () => { if (child) { try { child.kill(); } catch { /* already gone */ } child = null; } };
  return { hear, status, stop };
}

module.exports = { createListener, findListener, pythonCandidates, modelCandidates, hasFasterWhisper, NOT_READY };
