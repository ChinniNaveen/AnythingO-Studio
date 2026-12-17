// music-skill on this PC (issue #97, part 1 #98): set it up in Studio's tools folder and render a song.json.
// Setup downloads music-skill at one pinned commit, checks every file against electron/music-skill-files.json (SHA-256)
// before anything runs, makes a Python venv with its hash-checked NumPy, then runs music-skill's own bootstrap (pinned
// FluidSynth, FFmpeg, MS Basic bank; no Surge XT, which is GPL), fetches the sound banks Studio uses (each checked by the
// skill against its lock) and runs `studio.py doctor`. Each step is skipped when its result is already there.
// Only fixed commands ever run: music-skill's own scripts with fixed arguments. A song.json is data: it is checked
// (src/music-notes.mjs songProblems), saved with JSON.stringify and its path handed to `studio.py validate` and `render`.
// Nothing from inside a song reaches a command line, and Studio never runs code a model wrote.
import { createHash, randomUUID } from 'node:crypto';
import { cp, mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES_BANKS, NOTES_DISK_BYTES, NOTES_DOWNLOAD_BYTES, flStudioNotes, pieceStem, songProblems, styleGuideFor } from '../src/music-notes.mjs';
import { atomicWrite, safeRename } from './safe-fs.mjs';

const exists = async (file) => { try { await stat(file); return true; } catch { return false; } };
const MANIFEST_FILE = fileURLToPath(new URL('./music-skill-files.json', import.meta.url));

/** Replaces an existing directory safely on Windows (where rename over an existing directory throws EPERM/EEXIST). */
async function replaceDir(src, dest) {
  const bak = `${dest}.old-${randomUUID().slice(0, 8)}`;
  let hadDest = false;
  if (await exists(dest)) {
    await safeRename(dest, bak);
    hadDest = true;
  }
  try {
    await safeRename(src, dest);
  } catch (error) {
    if (hadDest) await safeRename(bak, dest).catch(() => {});
    throw error;
  }
  if (hadDest) await rm(bak, { recursive: true, force: true }).catch(() => {});
}

/** The pinned commit and the SHA-256 of every file in its skills/music-production folder. */
export async function readManifest() { return JSON.parse(await readFile(MANIFEST_FILE, 'utf8')); }

/** Where everything lives inside base (Studio's tools folder, e.g. AppData\Roaming\AnythingO Studio\tools\music-skill). */
export function skillPaths(base, platform = process.platform) {
  const venv = path.join(base, '.venv');
  return {
    base, venv, skill: path.join(base, 'music-production'), runtime: path.join(base, '.runtime'),
    python: platform === 'win32' ? path.join(venv, 'Scripts', 'python.exe') : path.join(venv, 'bin', 'python'),
    baseConfig: path.join(base, 'local-config.json'), config: path.join(base, 'local-config.studio.json'),
    done: path.join(base, 'studio-setup.json'), downloads: path.join(base, 'downloads'),
  };
}

/** Bytes used by a folder and everything in it. */
export async function folderBytes(dir) {
  let total = 0;
  let entries = [];
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return 0; }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += await folderBytes(full);
    else if (entry.isFile()) { try { total += (await stat(full)).size; } catch {} }
  }
  return total;
}

/** Ready (the screen shows Make) or not (it shows Set up, with the sizes). */
export async function skillStatus(base, platform = process.platform) {
  const paths = skillPaths(base, platform);
  let done = null;
  try { done = JSON.parse(await readFile(paths.done, 'utf8')); } catch {}
  const ready = !!done && done.doctor === 'PASS' && await exists(paths.config) && await exists(paths.python);
  return { ready, folder: base, usedBytes: ready ? Number(done.usedBytes) || 0 : 0, commit: done?.commit || '', downloadBytes: NOTES_DOWNLOAD_BYTES, diskBytes: NOTES_DISK_BYTES };
}

const listFiles = async (dir, prefix = '') => {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...await listFiles(path.join(dir, entry.name), rel));
    else out.push(rel);
  }
  return out;
};

/** Throws, naming the file, if any file is missing, changed or extra. */
export async function checkSkillFiles(dir, manifest) {
  const expected = manifest.files || {};
  const found = await listFiles(dir);
  const extra = found.filter((f) => !(f in expected));
  if (extra.length) throw new Error(`music-skill has a file that is not in the pinned list: ${extra.slice(0, 3).join(', ')}. Press Set up to install it again.`);
  for (const [file, hash] of Object.entries(expected)) {
    let bytes;
    try { bytes = await readFile(path.join(dir, ...file.split('/'))); } catch { throw new Error(`music-skill is missing ${file}. Press Set up to install it again.`); }
    if (createHash('sha256').update(bytes).digest('hex') !== hash) throw new Error(`music-skill's ${file} is not the pinned version (${String(manifest.commit).slice(0, 7)}). Press Set up to install it again.`);
  }
}

const tail = (r, n = 6) => `${r.stderr || ''}\n${r.stdout || ''}`.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-n).join(' · ').slice(0, 600);
const PYTHON_CANDIDATES = {
  win32: [['py', '-3.13'], ['py', '-3.12'], ['py', '-3.11'], ['py', '-3.10'], ['python'], ['python3']],
  other: [['python3.13'], ['python3.12'], ['python3.11'], ['python3.10'], ['python3'], ['python']],
};

/** The first Python 3.10 to 3.13 on this PC (music-skill's pinned NumPy needs one of those). */
export async function findPython(exec, platform = process.platform) {
  for (const [command, ...prefix] of PYTHON_CANDIDATES[platform === 'win32' ? 'win32' : 'other']) {
    let result;
    try { result = await exec(command, [...prefix, '--version'], { timeout: 20000 }); } catch { continue; }
    const minor = Number(/Python 3\.(\d+)/.exec(`${result?.stdout || ''} ${result?.stderr || ''}`)?.[1]);
    if (result?.code === 0 && minor >= 10 && minor <= 13) return { command, prefix };
  }
  throw new Error('music-skill needs Python 3.10 to 3.13 on this PC. Install Python 3.12 from https://www.python.org/downloads/ (tick "Add python.exe to PATH"), then press Set up again.');
}

/**
 * Sets music-skill up in base. tools: exec(file, args, { cwd, timeout }) -> { code, stdout, stderr };
 * download(url, file, onBytes); onProgress({ step, text }); platform; manifest (tests only).
 * Returns the new status (ready, usedBytes).
 */
export async function setupSkill(base, tools) {
  const { exec, download, onProgress = () => {}, platform = process.platform } = tools;
  const manifest = tools.manifest || await readManifest();
  const paths = skillPaths(base, platform);
  const step = (n, text) => onProgress({ step: n, of: 6, text: `Step ${n} of 6: ${text}` });
  const must = async (what, file, args, timeout = 60 * 60 * 1000) => {
    const result = await exec(file, args, { cwd: base, timeout });
    if (result.code !== 0) throw new Error(`${what} failed: ${tail(result) || `exit ${result.code}`}`);
    return result;
  };
  await mkdir(base, { recursive: true });
  const python = await findPython(exec, platform);

  step(1, 'getting music-skill and checking every file');
  let have = false;
  if (await exists(paths.skill)) { try { await checkSkillFiles(paths.skill, manifest); have = true; } catch { await rm(paths.skill, { recursive: true, force: true }); } }
  if (!have) {
    await rm(paths.downloads, { recursive: true, force: true });
    await mkdir(paths.downloads, { recursive: true });
    const archive = path.join(paths.downloads, `music-skill-${manifest.commit}.zip`);
    await download(`https://codeload.github.com/${manifest.repo || 'owoevan-dev/music-skill'}/zip/${manifest.commit}`, archive, (bytes) => onProgress({ step: 1, of: 6, text: `Step 1 of 6: getting music-skill (${(bytes / 1e6).toFixed(1)} MB)` }));
    const unpacked = path.join(paths.downloads, 'unpacked');
    // Python's own zip reader (it refuses paths that leave the folder); nothing in the archive runs.
    await must('Unpacking music-skill', python.command, [...python.prefix, '-I', '-m', 'zipfile', '-e', archive, unpacked], 10 * 60 * 1000);
    const [root] = (await readdir(unpacked, { withFileTypes: true })).filter((e) => e.isDirectory());
    if (!root) throw new Error('The music-skill download was empty. Press Set up to try again.');
    const source = path.join(unpacked, root.name, ...(manifest.folder || 'skills/music-production').split('/'));
    await checkSkillFiles(source, manifest);
    await rm(`${paths.skill}.new`, { recursive: true, force: true });
    await cp(source, `${paths.skill}.new`, { recursive: true });
    await replaceDir(`${paths.skill}.new`, paths.skill);
    await rm(paths.downloads, { recursive: true, force: true });
  }

  step(2, 'making a private Python with NumPy (hash-checked)');
  if (!await exists(paths.python)) {
    await must('Making the Python environment', python.command, [...python.prefix, '-I', '-m', 'venv', paths.venv], 10 * 60 * 1000);
    await must('Installing NumPy', paths.python, ['-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', '--require-hashes', '-r', path.join(paths.skill, 'requirements.txt')], 20 * 60 * 1000);
  }
  const script = (name) => path.join(paths.skill, 'scripts', name);
  const run = ['-B', '-E', '-s'];

  step(3, 'getting FluidSynth, FFmpeg and the basic sound bank (checked by music-skill)');
  if (!await exists(paths.baseConfig)) {
    await must('music-skill setup', paths.python, [...run, script('bootstrap.py'), ...(platform === 'win32' ? [] : ['--system']), '--no-surge', '--runtime', paths.runtime, '--config', paths.baseConfig]);
  }

  step(4, 'getting the orchestra, harp and piano sound banks (about 1.2 GB, checked by music-skill)');
  if (!await exists(paths.config)) {
    await must('Getting the sound banks', paths.python, [...run, script('fetch_soundbanks.py'), '--config', paths.baseConfig, '--runtime', paths.runtime, '--output', paths.config, '--only', NOTES_BANKS, '--delete-sources']);
  }

  step(5, 'checking everything (studio.py doctor)');
  const doctor = await must('The music-skill check', paths.python, [...run, script('studio.py'), 'doctor', '--config', paths.config], 10 * 60 * 1000);
  if (!/^PASS\b/m.test(doctor.stdout || '')) throw new Error(`The music-skill check did not pass: ${tail(doctor)}`);

  step(6, 'measuring the space used');
  const usedBytes = await folderBytes(base);
  await atomicWrite(paths.done, JSON.stringify({ commit: manifest.commit, doctor: 'PASS', usedBytes, at: new Date().toISOString() }, null, 2));
  onProgress({ step: 6, of: 6, text: `Ready. music-skill uses ${(usedBytes / 1e9).toFixed(2)} GB in ${base}.` });
  return skillStatus(base, platform);
}

const nextFolder = async (folder, stem) => {
  for (let n = 1; n < 10000; n += 1) { const dir = path.join(folder, `${stem}-v${String(n).padStart(3, '0')}`); if (!await exists(dir)) return dir; }
  throw new Error('Too many pieces with this name.');
};
const KEEP = ['preview.mp3', 'master.wav', 'master.flac', 'composition.mid', 'midi', 'stems', 'report.json'];

export const studioArgs = (paths) => ['-B', '-E', '-s', path.join(paths.skill, 'scripts', 'studio.py')];
export const ready = async (base, tools) => {
  const platform = tools.platform || process.platform;
  const paths = skillPaths(base, platform);
  if (!(await skillStatus(base, platform)).ready) throw new Error('Set up note-writing music first (the Set up button).');
  await checkSkillFiles(paths.skill, tools.manifest || await readManifest());
  return paths;
};

/** Validates and renders song into the existing folder piece, then moves the outputs up into it. */
async function renderInto(paths, piece, song, { exec, expression = '', onProgress = () => {} }, brief = null) {
  const songFile = path.join(piece, 'song.json');
  await atomicWrite(songFile, JSON.stringify(song, null, 1));
  const studio = studioArgs(paths);
  onProgress('Checking the notes (studio.py validate)…');
  const checked = await exec(paths.python, [...studio, 'validate', songFile], { cwd: piece, timeout: 5 * 60 * 1000 });
  if (checked.code !== 0) throw new Error(`music-skill found problems in the song: ${tail(checked, 12)}`);
  // Played like musicians (#97 quality): music-skill's musiclib.expression adds each player's timing and loudness
  // lines, phrase arches and chord spreads on top of the written notes. The written song is kept as song.written.json;
  // if the step fails, or its result does not validate, the written song is played as it is.
  if (expression) {
    onProgress('Adding player-like timing and loudness (musiclib.expression)…');
    const written = path.join(piece, 'song.written.json');
    const played = path.join(piece, 'song.played.json');
    await atomicWrite(written, JSON.stringify(song, null, 1));
    const shaped = await exec(paths.python, ['-B', '-E', '-s', expression, '--skill', paths.skill, '--input', written, '--output', played], { cwd: piece, timeout: 5 * 60 * 1000 });
    const ok = shaped.code === 0 && (await exec(paths.python, [...studio, 'validate', played], { cwd: piece, timeout: 5 * 60 * 1000 })).code === 0;
    if (ok) await safeRename(played, songFile);
    else { await rm(played, { force: true }); await rm(written, { force: true }); }
  }
  onProgress('Playing the notes on the CPU (studio.py render)… a minute is usual.');
  const out = path.join(piece, 'render');
  const cache = path.join(out, 'cache');
  const rendered = await exec(paths.python, [...studio, 'render', songFile, '--config', paths.config, '--output', out, '--cache', cache], { cwd: piece, timeout: 60 * 60 * 1000 });
  if (rendered.code !== 0) throw new Error(`music-skill could not render the song: ${tail(rendered, 8)}`);
  for (const name of KEEP) {
    const src = path.join(out, name);
    const dest = path.join(piece, name);
    const info = await stat(src).catch(() => null);
    if (!info) continue;
    if (info.isDirectory()) await replaceDir(src, dest);
    else await safeRename(src, dest);
  }
  // What is left in render/ is music-skill's working files (premix, cache, logs): the outputs above are what people use.
  await rm(out, { recursive: true, force: true }).catch(() => {});
  let report = {};
  try { report = JSON.parse(await readFile(path.join(piece, 'report.json'), 'utf8')); } catch {}
  const failed = Object.entries(report.checks || {}).filter(([, ok]) => ok === false).map(([name]) => name);
  let parts = [];
  try { parts = (await readdir(path.join(piece, 'midi'))).filter((f) => /\.mid$/i.test(f)).map((f) => f.replace(/\.mid$/i, '')); } catch {}
  await atomicWrite(path.join(piece, 'FOR-FL-STUDIO.txt'), flStudioNotes({ song, brief, parts }));
  onProgress(`Ready: ${path.basename(piece)} (${parts.length} part${parts.length === 1 ? '' : 's'}${failed.length ? `; failed checks: ${failed.join(', ')}` : ', no failed checks'}).`);
  return { folder: piece, song: songFile, preview: path.join(piece, 'preview.mp3'), master: path.join(piece, 'master.wav'), parts, failed, status: report.status || '' };
}

/**
 * Renders one song.json into a new folder inside folder. tools: exec (as setupSkill), onProgress(text), platform,
 * manifest (tests only). Returns { folder, song, preview, master, parts, failed, status }.
 */
export async function renderSong(base, folder, song, tools) {
  const problems = songProblems(song);
  if (problems.length) throw new Error(problems.join(' '));
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw new Error('Choose a folder for your sounds first.');
  const paths = await ready(base, tools);
  await mkdir(folder, { recursive: true });
  const piece = await nextFolder(folder, pieceStem(song.title));
  await mkdir(piece);
  try { return await renderInto(paths, piece, song, tools); }
  catch (error) { await rm(piece, { recursive: true, force: true }).catch(() => {}); throw error; }
}

// ---- Part 2 (#99): a writer model composes; each round is checked here. ----

/** Is piece one of the piece folders Studio made inside folder? (The screen hands the path back each round.) */
export function isPieceFolder(folder, piece) {
  if (typeof folder !== 'string' || typeof piece !== 'string' || !path.isAbsolute(folder) || !path.isAbsolute(piece)) return false;
  const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  const rel = path.relative(fold(path.resolve(folder)), fold(path.resolve(piece)));
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel) && !rel.includes(path.sep) && /^[\w-]+-v\d{3}$/.test(rel);
}

/** The skill's own texts the writer reads (SKILL.md, schema.md, moods.md, a style guide, the installed presets). */
export async function notesReferences(base, { describe = '', style = 'auto', compact = false, platform = process.platform } = {}) {
  const { skill } = skillPaths(base, platform);
  const read = (rel) => readFile(path.join(skill, ...rel.split('/')), 'utf8');
  const styleName = styleGuideFor(describe, style);
  const presets = await read('references/soundbank-presets.md');
  // Only the banks installed now (the Instruments card can add more), plus the person's own converted instruments.
  let installed = [];
  try { installed = Object.keys(JSON.parse(await readFile(skillPaths(base, platform).config, 'utf8')).soundfonts || {}); } catch {}
  const banks = installed.length ? installed : NOTES_BANKS.split(',');
  const rows = presets.split(/\r?\n/).filter((line) => banks.some((b) => line.startsWith(`| \`${b}\` | `) && /\| \d+:\d+/.test(line)));
  let mine = [];
  try { mine = JSON.parse(await readFile(path.join(base, 'my-instruments.json'), 'utf8')).filter((m) => banks.includes(m.name)); } catch {}
  for (const m of mine) rows.push(`| \`${m.name}\` | 0:0 | ${String(m.display).replace(/\|/g, '/')} (the person's own instrument; use it when the description asks for it) | keys ${m.low}-${m.high} |`);
  return {
    banks: rows.join('\n'), styleName,
    schema: await read('references/schema.md'), moods: await read('references/moods.md'),
    // A small model on this PC gets only what it must have, so its context window holds the song too.
    ...(compact ? {} : { skill: await read('SKILL.md'), style: await read(`references/${styleName}`) }),
  };
}

/** A new, empty piece folder inside folder, named after the description. */
export async function startPiece(base, folder, name, tools) {
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw new Error('Choose a folder for your sounds first.');
  await ready(base, tools);
  await mkdir(folder, { recursive: true });
  const piece = await nextFolder(folder, pieceStem(name));
  await mkdir(path.join(piece, 'rounds'), { recursive: true });
  return piece;
}

/**
 * One round: saves the song as rounds/rN.song.json, runs `studio.py validate`, then `studio.py round` (review, draft
 * render, analysis, compared with the round before). Returns { valid, errors, status, questions, summary }.
 */
export async function checkRound(base, piece, round, song, tools) {
  const { exec } = tools;
  const n = Math.round(Number(round));
  if (!(n >= 1 && n <= 9)) throw new Error('Round must be 1 to 9.');
  const problems = songProblems(song);
  if (problems.length) return { valid: false, errors: problems.join(' '), questions: [] };
  const paths = await ready(base, tools);
  const rounds = path.join(piece, 'rounds');
  await mkdir(rounds, { recursive: true });
  const songFile = path.join(rounds, `r${n}.song.json`);
  await atomicWrite(songFile, JSON.stringify(song, null, 1));
  const studio = studioArgs(paths);
  const checked = await exec(paths.python, [...studio, 'validate', songFile], { cwd: rounds, timeout: 5 * 60 * 1000 });
  if (checked.code !== 0) return { valid: false, errors: tail(checked, 12) || `validate stopped (exit ${checked.code})`, questions: [] };
  const out = path.join(rounds, `r${n}`);
  await rm(out, { recursive: true, force: true });
  const previous = path.join(rounds, `r${n - 1}`);
  const args = [...studio, 'round', songFile, '--output', out, '--config', paths.config, '--cache', path.join(rounds, 'cache'), ...(n > 1 && await exists(path.join(previous, 'round.json')) ? ['--previous', previous] : [])];
  const done = await exec(paths.python, args, { cwd: rounds, timeout: 60 * 60 * 1000 });
  let info = {}; let review = {};
  try { info = JSON.parse(await readFile(path.join(out, 'round.json'), 'utf8')); } catch {}
  try { review = JSON.parse(await readFile(path.join(out, 'review', 'score_review.json'), 'utf8')); } catch {}
  if (done.code !== 0 || info.failed) return { valid: false, errors: info.failed?.error || tail(done, 10) || `round stopped (exit ${done.code})`, questions: [] };
  const questions = (Array.isArray(review.prompts) ? review.prompts : []).map((q) => String(q).slice(0, 400)).slice(0, 25);
  return { valid: true, status: info.status || '', questions, summary: String(done.stdout || '').trim().slice(0, 2500) };
}

/** The final render of the chosen song, with the brief saved beside it. Keeps the rounds for a look later. */
export async function finishPiece(base, piece, song, brief, tools) {
  const problems = songProblems(song);
  if (problems.length) throw new Error(problems.join(' '));
  const paths = await ready(base, tools);
  if (brief) await atomicWrite(path.join(piece, 'brief.json'), JSON.stringify(brief, null, 2));
  const made = await renderInto(paths, piece, song, tools, brief);
  await rm(path.join(piece, 'rounds', 'cache'), { recursive: true, force: true }).catch(() => {});
  return made;
}
