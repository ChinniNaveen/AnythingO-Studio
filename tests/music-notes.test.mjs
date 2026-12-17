import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { MOODS, NOTES_CHOICE, isNotes, moodSettings, notesBrief, settingsLine, songProblems } from '../src/music-notes.mjs';
import { checkSkillFiles, readManifest, renderSong, setupSkill, skillPaths, skillStatus } from '../electron/music-skill.mjs';

const temp = () => mkdtemp(path.join(tmpdir(), 'music-notes-'));
const sha = (text) => createHash('sha256').update(text).digest('hex');

test('the mood buttons: Sad is minor and slower, Happy is major and faster (music-skill references/moods.md)', () => {
  const sad = moodSettings('sad'); const happy = moodSettings('happy');
  assert.match(sad.key, /minor$/);
  assert.match(happy.key, /major$/);
  assert.ok(sad.bpm < happy.bpm);
  assert.equal(sad.articulation, 'legato');
  assert.equal(happy.articulation, 'staccato');
  assert.equal(moodSettings('peaceful').dynamics, 'soft');
  assert.equal(moodSettings('tense').dynamics, 'loud');
  assert.match(moodSettings('peaceful').key, /major$/);
  assert.match(moodSettings('tense').key, /minor$/);
  for (const id of ['sad', 'happy', 'peaceful', 'tense', 'hopeful', 'nostalgic', 'epic', 'romantic', 'other']) assert.ok(MOODS.some((m) => m.id === id), id);
  // A copy each time: changing the settings on screen never changes the table.
  moodSettings('sad').bpm = 1;
  assert.notEqual(moodSettings('sad').bpm, 1);
});

test('the settings line reads like the issue asks', () => {
  assert.equal(settingsLine({ key: 'D minor', bpm: 64, articulation: 'legato', dynamics: 'soft' }), 'D minor, 64 BPM, legato, soft');
  assert.equal(settingsLine(moodSettings('sad')), `${moodSettings('sad').key}, ${moodSettings('sad').bpm} BPM, legato, soft`);
});

test('a brief needs only a mood and a description', () => {
  const brief = notesBrief({ mood: 'sad', describe: '  a girl waits at the station in the rain  ' });
  assert.equal(brief.describe, 'a girl waits at the station in the rain');
  assert.equal(brief.seconds, 60);
  assert.equal(brief.settings.key, moodSettings('sad').key);
  assert.throws(() => notesBrief({ mood: 'sad', describe: '' }), /Describe the music/);
  assert.throws(() => notesBrief({ mood: 'nope', describe: 'x' }), /mood/);
  assert.throws(() => notesBrief({ mood: 'other', describe: 'x' }), /mood in your own words/);
  assert.equal(notesBrief({ mood: 'other', moodWords: 'wistful', describe: 'x' }).moodWords, 'wistful');
  const changed = notesBrief({ mood: 'sad', describe: 'x', seconds: 90, settings: { key: 'A minor', bpm: 58, articulation: 'legato', dynamics: 'medium' } });
  assert.equal(settingsLine(changed.settings), 'A minor, 58 BPM, legato, medium');
  assert.equal(changed.seconds, 90);
  assert.throws(() => notesBrief({ mood: 'sad', describe: 'x', seconds: 2 }), /seconds/);
  assert.throws(() => notesBrief({ mood: 'sad', describe: 'x', settings: { key: 'H major' } }), /key/);
  assert.ok(isNotes(NOTES_CHOICE));
  assert.ok(!isNotes('ace-step:local'));
});

test('a song.json must be a music-production project; anything else is refused before it is written', () => {
  assert.deepEqual(songProblems({ schema: 'music-production/v1', title: 'A', clock: { bars: 4 }, tracks: [{ id: 'p', notes: [] }] }), []);
  assert.ok(songProblems('import os').length);
  assert.ok(songProblems([]).length);
  assert.ok(songProblems({ schema: 'other', tracks: [{}] }).some((p) => /schema/.test(p)));
  assert.ok(songProblems({ schema: 'music-production/v1', tracks: [] }).some((p) => /part/.test(p)));
});

test('a clean folder is "not set up", so the screen shows a Set up button', async () => {
  const base = await temp();
  const status = await skillStatus(base);
  assert.equal(status.ready, false);
  assert.ok(status.downloadBytes > 0);
});

test('every music-skill file is checked against the pinned list; one changed byte stops the setup', async () => {
  const dir = await temp();
  const manifest = { commit: 'abc', files: { 'SKILL.md': sha('hello'), 'scripts/studio.py': sha('print(1)') } };
  await mkdir(path.join(dir, 'scripts'), { recursive: true });
  await writeFile(path.join(dir, 'SKILL.md'), 'hello');
  await writeFile(path.join(dir, 'scripts/studio.py'), 'print(1)');
  await checkSkillFiles(dir, manifest);
  await writeFile(path.join(dir, 'scripts/studio.py'), 'print(2)');
  await assert.rejects(checkSkillFiles(dir, manifest), /scripts\/studio\.py/);
  await writeFile(path.join(dir, 'scripts/studio.py'), 'print(1)');
  await writeFile(path.join(dir, 'scripts/extra.py'), 'print(3)');
  await assert.rejects(checkSkillFiles(dir, manifest), /extra\.py/);
  const real = await readManifest();
  assert.equal(real.commit, '229892c0af07a98e14edcd283ba7e201c6a67eb7');
  assert.ok(real.files['scripts/studio.py'] && real.files['SKILL.md'] && real.files['references/moods.md']);
});

// A fake PC: records every program Studio starts, and makes the files a real render would.
function fakePc(base, { validate = { code: 0, stdout: '{"tracks":1}' } } = {}) {
  const calls = [];
  const exec = async (file, args, options = {}) => {
    calls.push({ file, args, cwd: options.cwd });
    if (args.includes('--version')) return { code: 0, stdout: 'Python 3.12.4', stderr: '' };
    const command = args[args.indexOf(path.join(skillPaths(base).skill, 'scripts', 'studio.py')) + 1];
    if (command === 'validate') return { stderr: '', ...validate };
    if (command === 'render') {
      const out = args[args.indexOf('--output') + 1];
      await mkdir(path.join(out, 'midi'), { recursive: true }); await mkdir(path.join(out, 'stems'), { recursive: true });
      for (const f of ['master.wav', 'preview.mp3', 'midi/violin.mid', 'midi/piano.mid', 'stems/violin.wav', 'stems/piano.wav']) await writeFile(path.join(out, f), 'x');
      await writeFile(path.join(out, 'report.json'), JSON.stringify({ status: 'TECHNICAL_PASS_AUDITION_PENDING', checks: { finite: true, no_clipping: true } }));
      return { code: 0, stdout: 'Failed checks: none.', stderr: '' };
    }
    return { code: 0, stdout: '', stderr: '' };
  };
  return { calls, exec };
}
const readyBase = async () => {
  const base = await temp();
  const paths = skillPaths(base);
  await mkdir(path.join(paths.skill, 'scripts'), { recursive: true });
  await writeFile(path.join(paths.skill, 'scripts', 'studio.py'), 'print(1)');
  await mkdir(path.dirname(paths.python), { recursive: true });
  await writeFile(paths.python, '');
  await writeFile(paths.config, '{}');
  await writeFile(paths.done, JSON.stringify({ commit: 'x', doctor: 'PASS', usedBytes: 5 }));
  return base;
};
const PINNED = { commit: 'abc', files: { 'scripts/studio.py': sha('print(1)') } };
const SCRIPTY = {
  schema: 'music-production/v1', title: 'Rain "$(calc)" `rm -rf /`', clock: { bars: 4, meter: [4, 4], tempo: [[0, 64]] },
  decisions: ["__import__('os').system('calc')", '<script>alert(1)</script>'],
  tracks: [{ id: 'violin', role: 'lead', notes: [{ id: 'v1', on: 0, duration: 4, pitch: 62 }] }],
};

test('Studio never runs what is inside a song.json: it is written as data and only handed to validate and render', async () => {
  const base = await readyBase(); const music = await temp();
  const pc = fakePc(base);
  const made = await renderSong(base, music, SCRIPTY, { exec: pc.exec, manifest: PINNED });
  const paths = skillPaths(base);
  const studio = path.join(paths.skill, 'scripts', 'studio.py');
  // Every program started is the setup's own Python running music-skill's studio.py: validate first, then render.
  assert.deepEqual(pc.calls.map((c) => c.file), [paths.python, paths.python]);
  assert.deepEqual(pc.calls.map((c) => c.args[c.args.indexOf(studio) + 1]), ['validate', 'render']);
  for (const call of pc.calls) {
    assert.deepEqual(call.args.slice(0, 4), ['-B', '-E', '-s', studio], 'python -B -E -s studio.py …');
    // The folder name comes from the title with only letters, digits and dashes kept; nothing else from the song is on it.
    assert.ok(!call.args.some((a) => /[$`<>"'();|&]|__import__|rm -rf/.test(a)), 'no text from the song reaches a command line');
  }
  // The song is saved as JSON data, unchanged.
  assert.deepEqual(JSON.parse(await readFile(path.join(made.folder, 'song.json'), 'utf8')), SCRIPTY);
  assert.equal(pc.calls[0].args.at(-1), path.join(made.folder, 'song.json'));
});

test('a render makes preview.mp3, master.wav, one MIDI and one stem per part, each time in a new folder', async () => {
  const base = await readyBase(); const music = await temp();
  const pc = fakePc(base);
  const song = { ...SCRIPTY, title: 'Station in the rain' };
  const first = await renderSong(base, music, song, { exec: pc.exec, manifest: PINNED });
  const second = await renderSong(base, music, song, { exec: pc.exec, manifest: PINNED });
  assert.notEqual(first.folder, second.folder);
  assert.match(path.basename(first.folder), /^Station-in-the-rain-v001$/);
  assert.match(path.basename(second.folder), /^Station-in-the-rain-v002$/);
  for (const made of [first, second]) {
    const files = await readdir(made.folder);
    for (const f of ['preview.mp3', 'master.wav', 'song.json', 'midi', 'stems']) assert.ok(files.includes(f), f);
    assert.deepEqual(made.parts.sort(), ['piano', 'violin']);
    assert.deepEqual(made.failed, []);
  }
});

test('a song that fails validate stops with its messages and leaves nothing half made', async () => {
  const base = await readyBase(); const music = await temp();
  const pc = fakePc(base, { validate: { code: 2, stdout: '', stderr: "ERROR: missing field 'clock'" } });
  await assert.rejects(renderSong(base, music, SCRIPTY, { exec: pc.exec, manifest: PINNED }), /missing field 'clock'/);
  assert.equal(pc.calls.length, 1);
  await assert.rejects(renderSong(base, music, { schema: 'x' }, { exec: pc.exec, manifest: PINNED }), /schema/);
  assert.equal(pc.calls.length, 1, 'a song that is not a project never reaches Python');
});

test('render refuses when music-skill is not set up', async () => {
  const base = await temp(); const music = await temp();
  await assert.rejects(renderSong(base, music, SCRIPTY, { exec: fakePc(base).exec, manifest: PINNED }), /Set up/);
});

test('setup runs only fixed commands, in order, and records the disk space used', async () => {
  const base = await temp();
  const calls = [];
  const paths = skillPaths(base, 'win32');
  const manifest = { commit: 'abc', folder: 'skills/music-production', files: { 'SKILL.md': sha('hi'), 'requirements.txt': sha('numpy==2.1.2 --hash=sha256:aa') } };
  const exec = async (file, args) => {
    calls.push([path.basename(file), ...args.map((a) => (path.isAbsolute(a) ? path.relative(base, a).replaceAll('\\', '/') : a))]);
    if (args.includes('--version')) return { code: 0, stdout: 'Python 3.12.4', stderr: '' };
    const z = args.indexOf('zipfile');
    if (z > 0) { // python -m zipfile -e archive dest: what GitHub's zip holds
      const root = path.join(args[z + 3], 'music-skill-abc', 'skills', 'music-production');
      await mkdir(root, { recursive: true });
      await writeFile(path.join(root, 'SKILL.md'), 'hi'); await writeFile(path.join(root, 'requirements.txt'), 'numpy==2.1.2 --hash=sha256:aa');
    }
    if (args.includes('venv')) { await mkdir(path.dirname(paths.python), { recursive: true }); await writeFile(paths.python, ''); }
    if (args.some((a) => /bootstrap\.py$/.test(a))) await writeFile(paths.baseConfig, '{}');
    if (args.some((a) => /fetch_soundbanks\.py$/.test(a))) await writeFile(paths.config, '{}');
    if (args.includes('doctor')) return { code: 0, stdout: 'PASS: paths and pinned checksums verified', stderr: '' };
    return { code: 0, stdout: '', stderr: '' };
  };
  const steps = [];
  const status = await setupSkill(base, { exec, manifest, platform: 'win32', download: async (_url, file) => { await writeFile(file, 'zip'); }, onProgress: (p) => steps.push(p.step) });
  assert.equal(status.ready, true);
  assert.ok(status.usedBytes > 0);
  const names = calls.filter((c) => !c.includes('--version')).map((c) => c.find((a) => /\.py$/.test(a)) || `-m ${c[c.indexOf('-m') + 1]}`);
  assert.deepEqual(names, ['-m zipfile', '-m venv', '-m pip', 'music-production/scripts/bootstrap.py', 'music-production/scripts/fetch_soundbanks.py', 'music-production/scripts/studio.py']);
  const fetchCall = calls.find((c) => c.some((a) => /fetch_soundbanks/.test(a)));
  assert.ok(fetchCall.includes('--delete-sources'));
  assert.equal(fetchCall[fetchCall.indexOf('--only') + 1], 'vsco,vsco_strings,vsco_extra,vcsl,piano_osiris');
  assert.ok(calls.find((c) => c.some((a) => /bootstrap/.test(a))).includes('--no-surge'));
  assert.ok(calls.find((c) => c.includes('pip')).includes('--require-hashes'));
  assert.ok(steps.length >= 5);
  assert.equal((await skillStatus(base, 'win32')).ready, true);
  // Run again: nothing is downloaded or installed twice.
  calls.length = 0;
  await setupSkill(base, { exec, manifest, platform: 'win32', download: async () => { throw new Error('should not download'); } });
  assert.ok(!calls.some((c) => c.includes('zipfile') || c.some((a) => /bootstrap|fetch_soundbanks/.test(a))));
});

test('setup stops with a plain sentence when no Python 3.10 to 3.13 is found', async () => {
  const base = await temp();
  const exec = async () => ({ code: 0, stdout: 'Python 3.8.10', stderr: '' });
  await assert.rejects(setupSkill(base, { exec, platform: 'win32', download: async () => {} }), /Python 3\.10 to 3\.13/);
});
