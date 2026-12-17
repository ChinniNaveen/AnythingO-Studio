// Write the notes, part 4 (#102): which instruments the writer may use. music-skill plays SF2 sound banks only, so:
// - music-skill's own banks (references/soundbanks.md) are added or removed with its fetch_soundbanks.py;
// - a bank already downloaded by an earlier music-skill install is copied in when its hash is the locked build hash;
// - a Decent Sampler instrument (.dspreset + WAV/AIFF) is turned into an SF2 by Studio's dspreset_to_sf2.py, run with
//   the setup's own Python, and added to the configuration with its SHA-256.
// The person's own folders are only read. Kontakt, VST and other plugin instruments are listed, never converted.
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, rm, stat } from 'node:fs/promises';
import { ready, skillPaths, studioArgs } from './music-skill.mjs';
import { atomicWrite, isInsideReal, safeRename } from './safe-fs.mjs';
import { trashOrDelete } from './restore-points.mjs';

const exists = async (file) => { try { await stat(file); return true; } catch { return false; } };
const tail = (r, n = 6) => `${r.stderr || ''}\n${r.stdout || ''}`.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-n).join(' · ').slice(0, 600);
export const MY_PREFIX = 'my_';
export const fileHash = (file) => new Promise((resolve, reject) => {
  const h = createHash('sha256');
  createReadStream(file).on('error', reject).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex')));
});

/** music-skill's bank name rule: lower-case letters, digits and _ (48 at most), starting with a letter. */
export function bankName(display, taken = []) {
  const slug = String(display || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 37).replace(/_+$/, '');
  const stem = `${MY_PREFIX}${slug || 'instrument'}`;
  let name = stem; let n = 2;
  while (taken.includes(name)) name = `${stem}_${n++}`;
  return name;
}

const mineFile = (base) => path.join(base, 'my-instruments.json');
async function readJson(file, fallback) { try { return JSON.parse(await readFile(file, 'utf8')); } catch { return fallback; } }
/** Writes JSON through a new file and a rename, so a half-written configuration never stays. */
async function writeJson(file, data) {
  await atomicWrite(file, JSON.stringify(data, null, 2));
}

/** Rows of music-skill's references/soundbanks.md: { name, about, mb } (mb = size once built, when the row gives it). */
export function parseBankTable(text) {
  const rows = [];
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^\| `([a-z][a-z0-9_]*)` \| (.+?) \| /.exec(line);
    if (!m) continue;
    const words = m[2].replace(/^Built here from /, '');
    const built = /(\d+) MB built/.exec(m[2]) || /\((\d+) MB\b/.exec(m[2]);
    rows.push({ name: m[1], about: words.split(/: |, \d|\(/)[0].trim().slice(0, 90) || m[1], mb: built ? Number(built[1]) : null });
  }
  return rows;
}

/** Everything the Instruments card shows: music-skill's banks (installed or not) and the person's own converted ones. */
export async function instrumentsList(base, { platform = process.platform } = {}) {
  const paths = skillPaths(base, platform);
  let table = [];
  try { table = parseBankTable(await readFile(path.join(paths.skill, 'references', 'soundbanks.md'), 'utf8')); } catch {}
  const config = await readJson(paths.config, {});
  const installed = new Set(Object.keys(config.soundfonts || {}));
  const mine = (await readJson(mineFile(base), [])).filter((m) => installed.has(m.name));
  return { banks: table.map((b) => ({ ...b, installed: installed.has(b.name) })), mine };
}

/** The writer's preset rows for the person's own instruments (one program each, bank 0 program 0). */
export async function myPresetRows(base) {
  return (await readJson(mineFile(base), [])).map((m) => `| \`${m.name}\` | 0:0 | ${String(m.display).replace(/\|/g, '/')} (your own instrument, Decent Sampler) | keys ${m.low}-${m.high} |`).join('\n');
}

/**
 * Sets which of music-skill's banks are installed (names from references/soundbanks.md). Runs fetch_soundbanks.py with
 * exactly those, keeps the person's own banks, checks the result with `studio.py doctor`, and only then swaps the
 * configuration in. Banks taken out are deleted from Studio's tools folder to free the space.
 */
export async function setBanks(base, wanted, tools) {
  const { exec, onProgress = () => {} } = tools;
  const paths = await ready(base, tools);
  const known = new Set(parseBankTable(await readFile(path.join(paths.skill, 'references', 'soundbanks.md'), 'utf8')).map((b) => b.name));
  const names = [...new Set((wanted || []).map(String))].filter((n) => known.has(n));
  if (!names.length) throw new Error('Keep at least one instrument bank.');
  const old = await readJson(paths.config, {});
  const next = path.join(base, `local-config.next-${Date.now()}.json`);
  const script = (name) => path.join(paths.skill, 'scripts', name);
  onProgress(`Getting the instrument banks (${names.join(', ')}); banks already here are not downloaded again…`);
  const fetched = await exec(paths.python, ['-B', '-E', '-s', script('fetch_soundbanks.py'), '--config', paths.baseConfig, '--runtime', paths.runtime, '--output', next, '--only', names.join(','), '--delete-sources'], { cwd: base, timeout: 3 * 60 * 60 * 1000 });
  if (fetched.code !== 0) { await rm(next, { force: true }); throw new Error(`music-skill could not get the banks: ${tail(fetched)}`); }
  const config = await readJson(next, null);
  if (!config) throw new Error('music-skill wrote no configuration.');
  config.soundfonts = { ...(config.soundfonts || {}) };
  for (const [name, entry] of Object.entries(old.soundfonts || {})) if (name.startsWith(MY_PREFIX)) config.soundfonts[name] = entry;
  await writeJson(next, config);
  onProgress('Checking every bank (studio.py doctor)…');
  const doctor = await exec(paths.python, [...studioArgs(paths), 'doctor', '--config', next], { cwd: base, timeout: 30 * 60 * 1000 });
  if (doctor.code !== 0 || !/^PASS\b/m.test(doctor.stdout || '')) { await rm(next, { force: true }); throw new Error(`The music-skill check did not pass: ${tail(doctor)}`); }
  await safeRename(next, paths.config);
  const platform = tools.platform || process.platform;
  for (const [name, entry] of Object.entries(old.soundfonts || {})) {
    if (name.startsWith(MY_PREFIX) || config.soundfonts[name] || typeof entry?.path !== 'string') continue;
    if (await isInsideReal(paths.runtime, entry.path, { platform })) await rm(entry.path, { force: true }).catch(() => {});
  }
  return instrumentsList(base, tools);
}

async function walk(folder, { depth = 8, limit = 60000, onFile }) {
  let seen = 0;
  const visit = async (dir, level) => {
    if (level > depth || seen > limit) return;
    let entries = [];
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (++seen > limit) return;
      const full = path.join(dir, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory() && !/\.(vst3|clap|component)$/i.test(e.name)) await visit(full, level + 1);
      else await onFile(full, e);
    }
  };
  await visit(folder, 0);
}

/**
 * Copies banks an earlier music-skill install already built (runtime/build/<name>-bN.sf2) into Studio's tools folder,
 * each only when its SHA-256 is the build hash in music-skill's soundbank-lock.json. Returns the bank names found.
 */
export async function reuseEarlier(base, folder, tools) {
  const paths = await ready(base, tools);
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw new Error('Choose the earlier music-skill folder.');
  const lock = JSON.parse(await readFile(path.join(paths.skill, 'references', 'soundbank-lock.json'), 'utf8'));
  const wanted = new Map((lock.builds || []).map((b) => [`${b.name}-${String(b.version).split(/\s+/).pop()}.sf2`, b]));
  const found = [];
  const build = path.join(paths.runtime, 'build');
  await walk(folder, { depth: 5, onFile: async (file) => {
    const item = wanted.get(path.basename(file));
    if (!item || found.includes(item.name)) return;
    const target = path.join(build, path.basename(file));
    if (await exists(target) && await fileHash(target) === item.output_sha256) { found.push(item.name); return; }
    tools.onProgress?.(`Checking ${path.basename(file)}…`);
    if (await fileHash(file) !== item.output_sha256) return;
    await mkdir(build, { recursive: true });
    const part = `${target}.${randomUUID()}.partial`;
    try {
      await copyFile(file, part);
      if (await fileHash(part) !== item.output_sha256) { await rm(part, { force: true }).catch(() => {}); return; }
      await safeRename(part, target);
    } catch (error) {
      await rm(part, { force: true }).catch(() => {});
      throw error;
    }
    found.push(item.name);
  } });
  return found;
}

/**
 * What instruments a folder holds: Decent Sampler presets (which Studio can convert), and Kontakt, VST/CLAP and other
 * plugin instruments (which only a DAW can play). Reads names only.
 */
export async function findInstruments(folder) {
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw new Error('Choose a folder.');
  const decent = []; const other = new Map();
  await walk(folder, { onFile: async (file) => {
    const ext = path.extname(file).toLowerCase();
    if (ext === '.dspreset') {
      const bundle = path.basename(path.dirname(file)).replace(/\.dsbundle$/i, '');
      const preset = path.basename(file, ext);
      decent.push({ preset: file, name: preset.toLowerCase().startsWith(bundle.toLowerCase()) ? preset : `${bundle}: ${preset}` });
      return;
    }
    const kind = ext === '.nki' || ext === '.nkm' ? 'Kontakt' : ext === '.vst3' || ext === '.clap' ? 'Plugin' : ['.mse', '.mproduct', '.mdrummerpack', '.sbpack'].includes(ext) ? 'Plugin library' : '';
    if (!kind) return;
    const name = kind === 'Kontakt' ? path.basename(path.dirname(file)) : path.basename(file, path.extname(file));
    if (!other.has(name)) other.set(name, kind);
  } });
  decent.sort((a, b) => a.name.localeCompare(b.name));
  return { decent: decent.slice(0, 500), other: [...other].slice(0, 200).map(([name, kind]) => ({ name, kind })) };
}

/**
 * Turns one Decent Sampler preset into an SF2 in Studio's tools folder and adds it to music-skill's configuration.
 * tools.script is the path of dspreset_to_sf2.py. Returns { name, display, low, high, zones, bytes }.
 */
export async function addInstrument(base, preset, display, tools) {
  const { exec, script, onProgress = () => {} } = tools;
  const paths = await ready(base, tools);
  if (typeof preset !== 'string' || !path.isAbsolute(preset) || path.extname(preset).toLowerCase() !== '.dspreset' || !await exists(preset)) throw new Error('Choose a Decent Sampler preset (.dspreset).');
  const config = await readJson(paths.config, {});
  const label = String(display || path.basename(preset, '.dspreset')).replace(/[^\p{L}\p{N} '&().,:-]+/gu, ' ').trim().slice(0, 60) || 'Instrument';
  const name = bankName(label, Object.keys(config.soundfonts || {}));
  const out = path.join(paths.runtime, 'mine', `${name}.sf2`);
  await mkdir(path.dirname(out), { recursive: true });
  await rm(out, { force: true });
  onProgress(`Turning ${label} into a sound bank…`);
  const made = await exec(paths.python, ['-B', '-E', '-s', script, '--skill', paths.skill, '--preset', preset, '--output', out, '--name', label], { cwd: paths.runtime, timeout: 30 * 60 * 1000 });
  if (made.code !== 0) { await rm(out, { force: true }); throw new Error(`${label}: ${tail(made, 3).replace(/^ERROR: /, '')}`); }
  let info = {};
  try { info = JSON.parse(String(made.stdout).trim().split(/\r?\n/).pop()); } catch {}
  const sha256 = await fileHash(out);
  config.soundfonts = { ...(config.soundfonts || {}), [name]: { path: out, sha256, license: 'Your own instrument; follow its licence when you share music made with it', source: preset, version: `Converted by AnythingO Studio ${new Date().toISOString().slice(0, 10)}` } };
  await writeJson(paths.config, config);
  const entry = { name, display: label, low: info.low ?? 0, high: info.high ?? 127, zones: info.zones ?? 0, bytes: info.bytes ?? 0, source: preset };
  const mine = (await readJson(mineFile(base), [])).filter((m) => m.name !== name);
  await writeJson(mineFile(base), [...mine, entry]);
  return entry;
}

/** Takes one of the person's own instruments out (the converted bank only; their preset is never touched). */
export async function removeInstrument(base, name, { platform = process.platform, trashFn, allowPermanentFallback } = {}) {
  if (typeof name !== 'string' || !/^my_[a-z0-9_]+$/.test(name)) throw new Error('Only your own instruments can be removed here.');
  const paths = skillPaths(base, platform);
  const mineDir = path.join(paths.runtime, 'mine');
  const file = path.join(mineDir, `${name}.sf2`);
  if (!(await isInsideReal(mineDir, file, { platform }))) throw new Error('Only your own instruments can be removed here.');
  if (await exists(file)) {
    if (typeof trashFn === 'function' || allowPermanentFallback === false) {
      const res = await trashOrDelete(file, { trashFn, allowPermanentFallback: allowPermanentFallback === true });
      if (!res.trashed && !res.permanent) throw new Error(res.error || 'Could not move that sound bank to the Recycle Bin.');
    } else {
      await rm(file, { force: true });
    }
  }
  const config = await readJson(paths.config, {});
  const entry = config.soundfonts?.[name];
  if (entry) { delete config.soundfonts[name]; await writeJson(paths.config, config); }
  await writeJson(mineFile(base), (await readJson(mineFile(base), [])).filter((m) => m.name !== name));
  return instrumentsList(base, { platform });
}
