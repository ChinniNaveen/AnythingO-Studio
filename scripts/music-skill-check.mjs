// A real end-to-end check of "Write the notes" (issue #97 part 1, #98) without the app: sets music-skill up in an
// empty folder exactly as Studio does (electron/music-skill.mjs), then renders the test song twice into a music folder.
// Run by .github/workflows/music-skill-setup.yml on a Windows runner; it also works on a PC:
//   node scripts/music-skill-check.mjs <empty tools folder> <music folder>
// Exits 1 with the reason if any step fails.
import { execFile } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { notesReferences, renderSong, setupSkill } from '../electron/music-skill.mjs';
import { addInstrument, findInstruments, instrumentsList, setBanks } from '../electron/music-instruments.mjs';
import { fileURLToPath } from 'node:url';

const [base, music] = process.argv.slice(2).map((p) => path.resolve(p));
if (!base || !music) { console.error('Usage: node scripts/music-skill-check.mjs <empty tools folder> <music folder>'); process.exit(2); }
const exec = (file, args, { cwd, timeout } = {}) => new Promise((resolve) => execFile(file, args, { cwd, timeout, windowsHide: true, maxBuffer: 1 << 26 },
  (error, stdout, stderr) => resolve({ code: error ? (typeof error.code === 'number' ? error.code : -1) : 0, stdout: String(stdout || ''), stderr: String(stderr || (error && !stdout ? error.message : '')) })));
const download = async (url, file) => { const res = await fetch(url, { redirect: 'follow' }); if (!res.ok) throw new Error(`${url} answered ${res.status}`); await pipeline(Readable.fromWeb(res.body), createWriteStream(file)); };
let last = '';
const onProgress = (p) => { const text = typeof p === 'string' ? p : p.text; if (text !== last && !/MB\)$/.test(text)) console.log(`  ${text}`); last = text; };

try {
  let t = Date.now();
  console.log(`Setting up music-skill in ${base}`);
  const status = await setupSkill(base, { exec, download, onProgress });
  console.log(`SETUP OK in ${((Date.now() - t) / 1000).toFixed(0)} s: ready=${status.ready}, used ${(status.usedBytes / 1e9).toFixed(2)} GB, commit ${status.commit}`);
  const song = JSON.parse(await readFile(new URL('../tests/fixtures/music-notes/station-in-the-rain.song.json', import.meta.url), 'utf8'));
  const folders = [];
  for (let i = 0; i < 2; i++) {
    t = Date.now();
    const made = await renderSong(base, music, song, { exec, onProgress });
    const sizes = {};
    for (const f of ['preview.mp3', 'master.wav', 'song.json', ...made.parts.flatMap((p) => [`midi/${p}.mid`, `stems/${p}.wav`])]) sizes[f] = (await stat(path.join(made.folder, ...f.split('/')))).size;
    if (Object.values(sizes).some((n) => !n)) throw new Error(`An empty file in ${made.folder}: ${JSON.stringify(sizes)}`);
    if (made.failed.length) throw new Error(`Failed checks: ${made.failed.join(', ')}`);
    console.log(`RENDER OK in ${((Date.now() - t) / 1000).toFixed(1)} s: ${path.basename(made.folder)} · parts ${made.parts.join(', ')} · ${made.status} · ${JSON.stringify(sizes)}`);
    folders.push(made.folder);
  }
  if (folders[0] === folders[1]) throw new Error('The second render reused the first folder.');
  // Part 4 (#102): add one more music-skill bank, turn the fixture Decent Sampler instrument into a bank, render with it.
  t = Date.now();
  const before = (await instrumentsList(base)).banks.filter((b) => b.installed).map((b) => b.name);
  const list = await setBanks(base, [...before, 'cello_bigcat'], { exec, onProgress });
  if (!list.banks.find((b) => b.name === 'cello_bigcat')?.installed) throw new Error('cello_bigcat was not installed.');
  console.log(`BANK OK in ${((Date.now() - t) / 1000).toFixed(0)} s: ${list.banks.filter((b) => b.installed).map((b) => b.name).join(', ')}`);
  const mine = fileURLToPath(new URL('../tests/fixtures/music-notes/My Instruments', import.meta.url));
  const found = await findInstruments(mine);
  if (found.decent.length !== 1 || !found.other.length) throw new Error(`Found ${JSON.stringify(found)}`);
  const script = fileURLToPath(new URL('../electron/dspreset_to_sf2.py', import.meta.url));
  const added = await addInstrument(base, found.decent[0].preset, found.decent[0].name, { exec, script, onProgress });
  const refs = await notesReferences(base, { describe: 'test' });
  if (!refs.banks.includes(added.name) || !refs.banks.includes('cello_bigcat')) throw new Error('The writer is not offered the new instruments.');
  const withMine = { ...song, title: 'Station with my instrument', tracks: song.tracks.map((tr) => (tr.id === 'violin' ? { ...tr, soundfont: added.name, program: 0, bank: 0 } : tr)) };
  const expression = fileURLToPath(new URL('../electron/notes_expression.py', import.meta.url));
  const made = await renderSong(base, music, withMine, { exec, onProgress, expression });
  if (!(await readFile(path.join(made.folder, 'song.written.json'), 'utf8')).length) throw new Error('The player-like step did not run.');
  if (made.failed.length || !made.parts.includes('violin')) throw new Error(`Render with ${added.name}: ${JSON.stringify(made)}`);
  console.log(`MY INSTRUMENT OK: ${added.display} as ${added.name} (keys ${added.low}-${added.high}, ${added.zones} zones), rendered ${path.basename(made.folder)}`);
  console.log('ALL OK');
} catch (error) {
  console.error(`FAILED: ${error.message}`);
  process.exit(1);
}
