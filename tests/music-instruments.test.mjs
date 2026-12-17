// Part 4 of issue #97 (#102): the Instruments card. music-skill banks, banks from an earlier install, own instruments.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addInstrument, bankName, findInstruments, instrumentsList, parseBankTable, removeInstrument, reuseEarlier, setBanks } from '../electron/music-instruments.mjs';
import { notesReferences, skillPaths } from '../electron/music-skill.mjs';

const temp = () => mkdtemp(path.join(tmpdir(), 'music-instr-'));
const sha = (text) => createHash('sha256').update(text).digest('hex');
const MINE = fileURLToPath(new URL('./fixtures/music-notes/My Instruments', import.meta.url));
const TABLE = [
  '| Bank | What | Licence |',
  '| `vsco` | Built here from VSCO 2 Community Edition WAVs: section strings (sustain), horn (400 MB of WAVs fetched, 230 MB built) | CC0 |',
  '| `piano_osiris` | Built here from Osiris Piano: a grand piano (177 MB of FLAC fetched, 398 MB built) | CC0 |',
  '| `cello_bigcat` | Built here from Karoryfer x bigcat cello: a solo cello, sustained (127 MB of WAVs fetched, 82 MB built) | CC0 |',
].join('\n');
const PRESETS = '| `vsco` | 0:40 | Violin | 55-103 |\n| `cello_bigcat` | 0:0 | Cello | 36-81 |\n| `piano_osiris` | 0:0 | Grand | 21-108 |\n';
const LOCK = { builds: [{ name: 'cello_bigcat', version: 'build b2', output_sha256: sha('CELLO BANK') }] };
const files = {
  'scripts/studio.py': 'print(1)', 'scripts/fetch_soundbanks.py': 'print(2)', 'references/soundbanks.md': TABLE,
  'references/soundbank-presets.md': PRESETS, 'references/soundbank-lock.json': JSON.stringify(LOCK), 'references/schema.md': 's', 'references/moods.md': 'm',
};
const PINNED = { commit: 'abc', files: Object.fromEntries(Object.entries(files).map(([f, t]) => [f, sha(t)])) };
const readyBase = async (soundfonts = { vsco: { path: '/x/vsco.sf2', sha256: 'a' }, piano_osiris: { path: '/x/p.sf2', sha256: 'b' } }) => {
  const base = await temp();
  const paths = skillPaths(base);
  for (const [f, t] of Object.entries(files)) { await mkdir(path.dirname(path.join(paths.skill, f)), { recursive: true }); await writeFile(path.join(paths.skill, f), t); }
  await mkdir(path.dirname(paths.python), { recursive: true });
  await writeFile(paths.python, '');
  await writeFile(paths.config, JSON.stringify({ fluidsynth: { path: '/x/fs' }, soundfonts }));
  await writeFile(paths.done, JSON.stringify({ commit: 'x', doctor: 'PASS', usedBytes: 5 }));
  return base;
};
// A fake PC: records programs; fetch writes the config it is asked for; the converter writes an SF2.
function fakePc(base, { doctor = 'PASS: all banks verified' } = {}) {
  const calls = [];
  const exec = async (file, args) => {
    calls.push({ file, args });
    const script = path.basename(args[3] || '');
    if (script === 'fetch_soundbanks.py') {
      const only = args[args.indexOf('--only') + 1].split(',');
      const soundfonts = Object.fromEntries(only.map((n) => [n, { path: path.join(skillPaths(base).runtime, 'build', `${n}.sf2`), sha256: 'h' }]));
      await writeFile(args[args.indexOf('--output') + 1], JSON.stringify({ fluidsynth: { path: '/x/fs' }, soundfonts }));
      return { code: 0, stdout: 'ok', stderr: '' };
    }
    if (script === 'studio.py' && args.includes('doctor')) return { code: doctor.startsWith('PASS') ? 0 : 1, stdout: doctor, stderr: '' };
    if (script === 'dspreset_to_sf2.py') {
      await writeFile(args[args.indexOf('--output') + 1], 'SF2 BANK');
      return { code: 0, stdout: JSON.stringify({ zones: 3, samples: 3, low: 48, high: 84, bytes: 8 }), stderr: '' };
    }
    return { code: 1, stdout: '', stderr: 'unexpected' };
  };
  return { calls, exec };
}

test('the bank list comes from music-skill\'s own table, with sizes', () => {
  const rows = parseBankTable(TABLE);
  assert.deepEqual(rows.map((r) => r.name), ['vsco', 'piano_osiris', 'cello_bigcat']);
  assert.equal(rows[2].mb, 82);
  assert.match(rows[2].about, /cello/);
});

test('own instrument names follow music-skill\'s rule and never clash', () => {
  assert.equal(bankName('Slinky Violin'), 'my_slinky_violin');
  assert.equal(bankName('Folk Art Violin - Cassette Pong'), 'my_folk_art_violin_cassette_pong');
  assert.equal(bankName('Slinky Violin', ['my_slinky_violin']), 'my_slinky_violin_2');
  assert.match(bankName('!!!'), /^my_[a-z0-9_]+$/);
  assert.ok(bankName('x'.repeat(200)).length <= 48);
});

test('Add my instruments finds Decent Sampler presets, names Kontakt and plugins, and never writes in the folder', async () => {
  const listing = async (dir) => (await readdir(dir, { recursive: true })).sort().join('\n');
  const before = await listing(MINE);
  const found = await findInstruments(MINE);
  assert.deepEqual(found.decent.map((d) => d.name), ['Test Sine']);
  assert.ok(found.decent[0].preset.endsWith('Test Sine.dspreset'));
  assert.deepEqual(found.other.map((o) => o.kind).sort(), ['Kontakt', 'Plugin']);
  assert.equal(await listing(MINE), before, 'the folder is unchanged');
});

test('adding an instrument runs only Studio\'s converter with fixed arguments and offers it to the writer', async () => {
  const base = await readyBase(); const pc = fakePc(base);
  const preset = path.join(MINE, 'Test Sine.dsbundle', 'Test Sine.dspreset');
  const added = await addInstrument(base, preset, 'Test Sine', { exec: pc.exec, manifest: PINNED, script: '/studio/dspreset_to_sf2.py' });
  assert.equal(added.name, 'my_test_sine');
  assert.equal(added.low, 48);
  const paths = skillPaths(base);
  assert.deepEqual(pc.calls[0].args, ['-B', '-E', '-s', '/studio/dspreset_to_sf2.py', '--skill', paths.skill, '--preset', preset, '--output', path.join(paths.runtime, 'mine', 'my_test_sine.sf2'), '--name', 'Test Sine']);
  const config = JSON.parse(await readFile(paths.config, 'utf8'));
  assert.equal(config.soundfonts.my_test_sine.sha256, sha('SF2 BANK'));
  assert.ok(config.soundfonts.vsco, 'the other banks stay');
  const refs = await notesReferences(base, { describe: 'x', compact: true });
  assert.match(refs.banks, /`my_test_sine` \| 0:0 \| Test Sine/);
  assert.match(refs.banks, /`vsco`/);
  assert.ok(!/cello_bigcat/.test(refs.banks), 'a bank not installed is not offered');
  assert.equal((await instrumentsList(base)).mine.length, 1);
  await assert.rejects(addInstrument(base, path.join(MINE, 'Synth.vst3'), 'x', { exec: pc.exec, manifest: PINNED, script: 's' }), /Decent Sampler preset/);
  const after = await removeInstrument(base, 'my_test_sine');
  assert.equal(after.mine.length, 0);
  assert.ok(!JSON.parse(await readFile(paths.config, 'utf8')).soundfonts.my_test_sine);
  await assert.rejects(removeInstrument(base, 'vsco'), /your own/);
});

test('ticking a bank fetches exactly the ticked ones, keeps your own instruments, and checks before swapping', async () => {
  const base = await readyBase({ vsco: { path: '/x/vsco.sf2', sha256: 'a' }, my_flute: { path: '/x/flute.sf2', sha256: 'c' } });
  const pc = fakePc(base);
  const list = await setBanks(base, ['vsco', 'cello_bigcat', 'not_a_bank'], { exec: pc.exec, manifest: PINNED });
  const fetchCall = pc.calls.find((c) => c.args.some((a) => a.endsWith('fetch_soundbanks.py')));
  assert.equal(fetchCall.args[fetchCall.args.indexOf('--only') + 1], 'vsco,cello_bigcat');
  assert.ok(fetchCall.args.includes('--delete-sources'));
  const config = JSON.parse(await readFile(skillPaths(base).config, 'utf8'));
  assert.deepEqual(Object.keys(config.soundfonts).sort(), ['cello_bigcat', 'my_flute', 'vsco']);
  assert.deepEqual(list.banks.filter((b) => b.installed).map((b) => b.name).sort(), ['cello_bigcat', 'vsco']);
  // A failed check leaves the working configuration as it was.
  const bad = fakePc(base, { doctor: 'FAIL: hash mismatch' });
  await assert.rejects(setBanks(base, ['piano_osiris'], { exec: bad.exec, manifest: PINNED }), /did not pass/);
  assert.deepEqual(Object.keys(JSON.parse(await readFile(skillPaths(base).config, 'utf8')).soundfonts).sort(), ['cello_bigcat', 'my_flute', 'vsco']);
  await assert.rejects(setBanks(base, [], { exec: pc.exec, manifest: PINNED }), /at least one/);
});

test('banks from an earlier music-skill folder are reused only when their checksum is music-skill\'s', async () => {
  const base = await readyBase(); const earlier = await temp();
  await mkdir(path.join(earlier, 'music-skill-runtime', 'build'), { recursive: true });
  await writeFile(path.join(earlier, 'music-skill-runtime', 'build', 'cello_bigcat-b2.sf2'), 'CELLO BANK');
  await writeFile(path.join(earlier, 'music-skill-runtime', 'build', 'vsco-b5.sf2'), 'not the locked bank');
  const found = await reuseEarlier(base, earlier, { manifest: PINNED });
  assert.deepEqual(found, ['cello_bigcat']);
  const copied = path.join(skillPaths(base).runtime, 'build', 'cello_bigcat-b2.sf2');
  assert.equal(await readFile(copied, 'utf8'), 'CELLO BANK');
  assert.ok((await stat(path.join(earlier, 'music-skill-runtime', 'build', 'cello_bigcat-b2.sf2'))).size > 0, 'the earlier copy stays');
  // A bank with the right name but the wrong contents is never copied.
  const base2 = await readyBase(); const wrong = await temp();
  await cp(earlier, wrong, { recursive: true });
  await writeFile(path.join(wrong, 'music-skill-runtime', 'build', 'cello_bigcat-b2.sf2'), 'changed');
  assert.deepEqual(await reuseEarlier(base2, wrong, { manifest: PINNED }), []);
});
