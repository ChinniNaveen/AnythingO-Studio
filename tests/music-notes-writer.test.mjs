// Part 2 of issue #97 (#99): a writer model composes song.json; music-skill checks each round; Studio stops honestly.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { NOTES_ROUNDS, barsFor, notesBrief, notesCostText, notesMessages, songFromReply, styleGuideFor, writeNotes } from '../src/music-notes.mjs';
import { checkRound, finishPiece, isPieceFolder, notesReferences, skillPaths, startPiece } from '../electron/music-skill.mjs';

const temp = () => mkdtemp(path.join(tmpdir(), 'music-writer-'));
const sha = (text) => createHash('sha256').update(text).digest('hex');
const SONG = JSON.parse(await readFile(new URL('./fixtures/music-notes/station-in-the-rain.song.json', import.meta.url), 'utf8'));
const brief = (mood = 'sad') => notesBrief({ mood, describe: 'a girl waits at the station in the rain', seconds: 60 });
const reply = (song) => `Here it is:\n\`\`\`json\n${JSON.stringify(song)}\n\`\`\``;

test('the writer is told the mood settings: Sad and Happy give different keys and tempos', () => {
  const sad = notesMessages(brief('sad'), { banks: '| `vsco` | ...' });
  const happy = notesMessages(brief('happy'), { banks: '| `vsco` | ...' });
  assert.equal(sad.length, 2);
  assert.match(sad[1].content, /D minor, 64 BPM, legato, soft/);
  assert.match(happy[1].content, /G major, 124 BPM, staccato/);
  assert.match(sad[1].content, /a girl waits at the station in the rain/);
  assert.match(sad[0].content, /ONLY the JSON object/);
  assert.match(sad[0].content, new RegExp(`"bars": ${barsFor(60, 64)}`));
  assert.equal(barsFor(60, 64), 16);
  assert.equal(styleGuideFor('solo piano'), 'piano-and-chamber.md');
  assert.equal(styleGuideFor('big orchestra for a chase'), 'film-score.md');
});

test('only JSON is taken from a reply; code or prose is refused, never run', () => {
  assert.deepEqual(songFromReply(reply(SONG)).song, SONG);
  assert.deepEqual(songFromReply(JSON.stringify(SONG)).song, SONG);
  assert.match(songFromReply("import os\nos.system('calc')").problem, /no JSON object/);
  assert.match(songFromReply('```python\nprint({"a": 1})\n```').problem, /not valid JSON|schema/);
  assert.match(songFromReply('{"schema": "other"}').problem, /schema/);
});

// A fake writer gives the songs in order; a fake check gives the round results in order.
const run = async (replies, results, extra = {}) => {
  const asked = []; const checked = [];
  const out = await writeNotes({
    brief: brief(), refs: {}, ...extra,
    ask: async (messages) => { asked.push(messages.map((m) => m.content)); return replies[asked.length - 1]; },
    check: async (song, round) => { checked.push(round); return results[checked.length - 1]; },
  }).catch((error) => error);
  return { out, asked, checked };
};
const good = (questions) => ({ valid: true, status: 'DRAFT_PASS', questions: Array.from({ length: questions }, (_, i) => `Question ${i + 1}?`), summary: 'peak -3 dBFS' });
const song = (title) => ({ ...SONG, title });

test('a round with no review questions stops at once: success', async () => {
  const { out, checked } = await run([reply(song('one'))], [good(0)]);
  assert.equal(out.stop, 'success');
  assert.equal(out.round, 1);
  assert.deepEqual(checked, [1]);
});

test('the review goes back to the writer, and Studio stops after 3 rounds with the best song', async () => {
  const { out, asked } = await run([reply(song('a')), reply(song('b')), reply(song('c'))], [good(4), good(2), good(1)]);
  assert.equal(NOTES_ROUNDS, 3);
  assert.equal(out.stop, 'rounds');
  assert.equal(out.round, 3);
  assert.equal(out.song.title, 'c');
  assert.equal(asked.length, 3);
  // Round 2 sees round 1's song and its review questions.
  assert.match(asked[1].at(-1), /Round 1 of 3/);
  assert.match(asked[1].at(-1), /Question 4\?/);
  assert.equal(out.history.length, 3);
});

test('no progress stops early and keeps the better song', async () => {
  const { out, asked } = await run([reply(song('a')), reply(song('b'))], [good(2), good(3)]);
  assert.equal(out.stop, 'no progress');
  assert.equal(out.song.title, 'a');
  assert.equal(out.round, 1);
  assert.equal(asked.length, 2);
});

test('the same refusal twice stops, and no valid song is a plain error with the last problem', async () => {
  const bad = { valid: false, errors: "piano: missing field 'notes'", questions: [] };
  const { out, checked } = await run([reply(song('a')), reply(song('b')), reply(song('c'))], [bad, bad, bad]);
  assert.ok(out instanceof Error);
  assert.match(out.message, /did not make a valid song in 2 rounds/);
  assert.match(out.message, /missing field 'notes'/);
  assert.deepEqual(checked, [1, 2]);
});

test('a reply that is not JSON never reaches music-skill, and the writer is told why', async () => {
  const { out, asked, checked } = await run(['I cannot write music.', reply(song('b'))], [good(0)]);
  assert.equal(out.stop, 'success');
  assert.equal(out.round, 2);
  assert.deepEqual(checked, [2]);
  assert.match(asked[1].at(-1), /no JSON object/);
});

test('Stop ends the rounds', async () => {
  const { out } = await run([reply(song('a'))], [good(2)], { stopped: () => true });
  assert.match(out.message, /Stopped/);
});

test('the cost is shown before Make, from the model price when Studio knows it', () => {
  assert.match(notesCostText('claude:claude-opus-5-5', 60), /^About \$\d+\.\d\d for one round, up to \$\d+\.\d\d for 3 rounds/);
  assert.match(notesCostText('ollama:qwen3.5:9b', 60), /^Free/);
  assert.match(notesCostText('openrouter:some/unknown-model', 60), /price not known/);
  assert.match(notesCostText('openai:YOUR_OPENAI_MODEL', 60), /Choose who writes/);
});

// ---- the desktop side of each round ----
const REFS = ['SKILL.md', 'references/schema.md', 'references/moods.md', 'references/film-score.md', 'references/piano-and-chamber.md'];
const PRESETS = '| `vsco` | 0:40 | Violin | 55-103 |\n| `fluidr3` | 0:0 | Piano | 21-108 |\n| `piano_osiris` | 0:0 | Grand | 21-108 |\n';
const PINNED = { commit: 'abc', files: { 'scripts/studio.py': sha('print(1)'), 'references/soundbank-presets.md': sha(PRESETS), ...Object.fromEntries(REFS.map((f) => [f, sha(`text of ${f}`)])) } };
const readyBase = async () => {
  const base = await temp();
  const paths = skillPaths(base);
  await mkdir(path.join(paths.skill, 'scripts'), { recursive: true });
  await mkdir(path.join(paths.skill, 'references'), { recursive: true });
  await writeFile(path.join(paths.skill, 'scripts', 'studio.py'), 'print(1)');
  for (const f of REFS) await writeFile(path.join(paths.skill, f), `text of ${f}`);
  await writeFile(path.join(paths.skill, 'references', 'soundbank-presets.md'), PRESETS);
  await mkdir(path.dirname(paths.python), { recursive: true });
  await writeFile(paths.python, '');
  await writeFile(paths.config, '{}');
  await writeFile(paths.done, JSON.stringify({ commit: 'x', doctor: 'PASS', usedBytes: 5 }));
  return base;
};
function fakePc(base, { validate = { code: 0, stdout: 'ok' } } = {}) {
  const calls = [];
  const studio = path.join(skillPaths(base).skill, 'scripts', 'studio.py');
  const exec = async (file, args) => {
    calls.push({ file, args });
    const command = args[args.indexOf(studio) + 1];
    if (command === 'validate') return { stderr: '', ...validate };
    const out = args[args.indexOf('--output') + 1];
    if (command === 'round') {
      await mkdir(path.join(out, 'review'), { recursive: true });
      await writeFile(path.join(out, 'round.json'), JSON.stringify({ status: 'DRAFT_PASS' }));
      await writeFile(path.join(out, 'review', 'score_review.json'), JSON.stringify({ prompts: ['Does the violin breathe?', 'Is bar 9 too busy?'] }));
      return { code: 0, stdout: 'Draft rendered.', stderr: '' };
    }
    if (command === 'render') {
      await mkdir(path.join(out, 'midi'), { recursive: true });
      for (const f of ['master.wav', 'preview.mp3', 'midi/violin.mid']) await writeFile(path.join(out, f), 'x');
      await writeFile(path.join(out, 'report.json'), JSON.stringify({ status: 'TECHNICAL_PASS_AUDITION_PENDING', checks: { finite: true } }));
      return { code: 0, stdout: '', stderr: '' };
    }
    return { code: 1, stdout: '', stderr: 'unexpected' };
  };
  return { calls, exec, studio };
}

test('the writer reads the skill texts; a model on this PC gets the short set', async () => {
  const base = await readyBase();
  const full = await notesReferences(base, { describe: 'solo piano' });
  assert.equal(full.styleName, 'piano-and-chamber.md');
  assert.match(full.skill, /SKILL\.md/);
  assert.match(full.banks, /`vsco`/);
  assert.match(full.banks, /`piano_osiris`/);
  assert.ok(!/fluidr3/.test(full.banks), 'only installed banks are offered');
  const small = await notesReferences(base, { describe: 'solo piano', compact: true });
  assert.equal(small.skill, undefined);
  assert.equal(small.style, undefined);
  assert.match(small.schema, /schema\.md/);
});

test('each round runs only validate and round on the saved song, and the round before is compared', async () => {
  const base = await readyBase(); const music = await temp();
  const pc = fakePc(base);
  const piece = await startPiece(base, music, 'a girl waits at the station', { exec: pc.exec, manifest: PINNED });
  assert.ok(isPieceFolder(music, piece));
  const r1 = await checkRound(base, piece, 1, SONG, { exec: pc.exec, manifest: PINNED });
  assert.equal(r1.valid, true);
  assert.deepEqual(r1.questions, ['Does the violin breathe?', 'Is bar 9 too busy?']);
  const r2 = await checkRound(base, piece, 2, SONG, { exec: pc.exec, manifest: PINNED });
  assert.equal(r2.valid, true);
  assert.deepEqual(pc.calls.map((c) => c.args[c.args.indexOf(pc.studio) + 1]), ['validate', 'round', 'validate', 'round']);
  for (const call of pc.calls) assert.deepEqual(call.args.slice(0, 4), ['-B', '-E', '-s', pc.studio]);
  assert.ok(!pc.calls[1].args.includes('--previous'));
  assert.equal(pc.calls[3].args[pc.calls[3].args.indexOf('--previous') + 1], path.join(piece, 'rounds', 'r1'));
  assert.deepEqual(JSON.parse(await readFile(path.join(piece, 'rounds', 'r2.song.json'), 'utf8')), SONG);
  // The final render puts the files in the piece folder and keeps the brief.
  const done = await finishPiece(base, piece, SONG, { mood: 'sad' }, { exec: pc.exec, manifest: PINNED });
  assert.equal(done.folder, piece);
  const files = await readdir(piece);
  for (const f of ['preview.mp3', 'master.wav', 'song.json', 'brief.json', 'rounds', 'midi']) assert.ok(files.includes(f), f);
});

test('a refused song comes back as the round result, not an error', async () => {
  const base = await readyBase(); const music = await temp();
  const pc = fakePc(base, { validate: { code: 2, stdout: '', stderr: "ERROR: piano: missing field 'notes'" } });
  const piece = await startPiece(base, music, 'x', { exec: pc.exec, manifest: PINNED });
  const r = await checkRound(base, piece, 1, SONG, { exec: pc.exec, manifest: PINNED });
  assert.equal(r.valid, false);
  assert.match(r.errors, /missing field 'notes'/);
  assert.equal(pc.calls.length, 1);
  const notProject = await checkRound(base, piece, 1, { schema: 'x' }, { exec: pc.exec, manifest: PINNED });
  assert.equal(notProject.valid, false);
  assert.equal(pc.calls.length, 1, 'a song that is not a project never reaches Python');
});

test('only Studio\'s own piece folders are accepted back from the screen', async () => {
  const music = await temp();
  assert.ok(isPieceFolder(music, path.join(music, 'Station-v001')));
  assert.ok(!isPieceFolder(music, path.join(music, '..', 'Station-v001')));
  assert.ok(!isPieceFolder(music, path.join(music, 'a', 'Station-v001')));
  assert.ok(!isPieceFolder(music, music));
  assert.ok(!isPieceFolder(music, 'Station-v001'));
  assert.ok(!isPieceFolder(music, path.join(music, 'Station')));
});

// ---- Part 3 (#100): Your music and FOR-FL-STUDIO.txt ----
test('FOR-FL-STUDIO.txt gives tempo, key, mood, the parts and the drag-in steps', async () => {
  const { flStudioNotes, songSeconds } = await import('../src/music-notes.mjs');
  assert.equal(songSeconds(SONG), 64);
  const text = flStudioNotes({ song: SONG, brief: { ...brief(), writer: 'claude:claude-opus-5-5' }, parts: ['piano', 'violin'] });
  for (const want of ['Tempo: 64 BPM, 4/4', 'Key: D minor', 'Mood: Sad', 'midi/violin.mid and stems/violin.wav', 'midi/piano.mid', 'Set the project tempo to 64 BPM', 'Playlist', 'Channel rack', 'Written by: claude:claude-opus-5-5', 'about 64 s']) assert.ok(text.includes(want), want);
  assert.match(text, /\r\n/, 'Windows line ends, so Notepad shows it right');
  // A song.json played from elsewhere has no brief: the tempo still comes from the song.
  assert.match(flStudioNotes({ song: SONG, parts: ['piano'] }), /Tempo: 64 BPM/);
});

test('a finished piece is one line in Your music, and earlier pieces stay', async () => {
  const { notesLibraryItem } = await import('../src/music-notes.mjs');
  const { addLibraryItem, readLibrary } = await import('../electron/sound-studio.mjs');
  const folder = await temp();
  const made = { folder: path.join(folder, 'Notes', 'Station-in-the-rain-v001'), preview: path.join(folder, 'Notes', 'Station-in-the-rain-v001', 'preview.mp3'), parts: ['piano', 'violin'] };
  await mkdir(made.folder, { recursive: true }); await writeFile(made.preview, 'x');
  await addLibraryItem(folder, { id: 'music-1', kind: 'music', name: 'older', file: path.join(folder, 'old.mp3') });
  const library = await addLibraryItem(folder, notesLibraryItem(made, SONG, { ...brief(), writer: 'ollama:qwen3.5:9b' }));
  assert.equal(library.items.length, 2);
  const item = library.items[1];
  assert.equal(item.kind, 'music');
  assert.equal(item.mood, 'Sad');
  assert.equal(item.seconds, 64);
  assert.equal(item.model, 'ollama:qwen3.5:9b');
  assert.equal(item.file, made.preview);
  assert.equal(item.folder, made.folder);
  assert.equal(item.missing, false);
  assert.equal(library.items[0].name, 'older');
  assert.equal((await readLibrary(folder)).items.length, 2);
  assert.equal(notesLibraryItem(made, SONG, null).model, 'music-skill');
});

test('the final render leaves FOR-FL-STUDIO.txt in the piece folder', async () => {
  const base = await readyBase(); const music = await temp();
  const pc = fakePc(base);
  const piece = await startPiece(base, music, 'station', { exec: pc.exec, manifest: PINNED });
  await finishPiece(base, piece, SONG, brief(), { exec: pc.exec, manifest: PINNED });
  const text = await readFile(path.join(piece, 'FOR-FL-STUDIO.txt'), 'utf8');
  assert.match(text, /Key: D minor/);
  assert.match(text, /midi\/violin\.mid/);
});

// ---- More moods, styles and quality (Naveen, 13 Nov: "more moods ... better outputs, high quality") ----
test('22 moods, each a valid starting point', async () => {
  const { MOODS, moodSettings } = await import('../src/music-notes.mjs');
  const { MUSIC_KEYS } = await import('../src/music-options.mjs');
  assert.ok(MOODS.length >= 22);
  assert.equal(new Set(MOODS.map((m) => m.id)).size, MOODS.length);
  for (const m of MOODS) {
    const s = moodSettings(m.id);
    assert.ok(MUSIC_KEYS.includes(s.key), `${m.id} key`);
    assert.ok(s.bpm >= 40 && s.bpm <= 200, `${m.id} tempo`);
  }
  // Dread is the frightening cues held soft and slow (moods.md, Unease); action is fast and loud.
  const dread = moodSettings('dread');
  assert.match(dread.key, /minor$/); assert.equal(dread.dynamics, 'soft'); assert.ok(dread.bpm <= 66);
  assert.ok(moodSettings('action').bpm > 140);
  assert.ok(moodSettings('lullaby').bpm < moodSettings('festive').bpm);
});

test('the style guide follows the chosen style, or the description\'s words', async () => {
  const { STYLES } = await import('../src/music-notes.mjs');
  assert.equal(styleGuideFor('a lo-fi hip hop beat for studying'), 'beats.md');
  assert.equal(styleGuideFor('a boss fight in an RPG'), 'game-music.md');
  assert.equal(styleGuideFor('a girl waits at the station in the rain'), 'film-score.md');
  assert.equal(styleGuideFor('anything', 'jazz'), 'jazz-and-funk.md');
  assert.ok(STYLES.length >= 12);
  const b = notesBrief({ mood: 'sad', describe: 'x', style: 'baroque' });
  assert.equal(b.style, 'baroque');
  assert.equal(notesBrief({ mood: 'sad', describe: 'x', style: 'nonsense' }).style, 'auto');
  const msgs = notesMessages(b, {});
  assert.match(msgs[1].content, /Style: Baroque/);
});

test('the writer is asked for a release-ready piece: bus mix, full arrangement, form, dynamics and legato', () => {
  const system = notesMessages(brief(), {})[0].content;
  for (const want of ['"chain": "bus"', '"rules": 2', '"target_lufs": -14', '"dynamics": "wide"', '4 to 8 parts', 'climax', '"performance.dynamics"', '"mode": "crossfade"', '"performance.offset_ms"', '48 kHz / 24-bit']) assert.ok(system.includes(want), want);
});

test('the final version is played like musicians, and the written notes are kept', async () => {
  const base = await readyBase(); const music = await temp();
  const pc = fakePc(base);
  const shapedExec = async (file, args, o) => {
    if (args.includes('/studio/notes_expression.py')) {
      const song = JSON.parse(await readFile(args[args.indexOf('--input') + 1], 'utf8'));
      song.decisions = ['shaped'];
      await writeFile(args[args.indexOf('--output') + 1], JSON.stringify(song));
      return { code: 0, stdout: '{"parts":2}', stderr: '' };
    }
    return pc.exec(file, args, o);
  };
  const piece = await startPiece(base, music, 'station', { exec: shapedExec, manifest: PINNED });
  await finishPiece(base, piece, SONG, brief(), { exec: shapedExec, manifest: PINNED, expression: '/studio/notes_expression.py' });
  assert.deepEqual(JSON.parse(await readFile(path.join(piece, 'song.json'), 'utf8')).decisions, ['shaped']);
  assert.deepEqual(JSON.parse(await readFile(path.join(piece, 'song.written.json'), 'utf8')), SONG);
  // If that step fails, the written notes are played as they are.
  const failing = async (file, args, o) => (args.includes('/studio/notes_expression.py') ? { code: 2, stdout: '', stderr: 'ERROR: x' } : pc.exec(file, args, o));
  const piece2 = await startPiece(base, music, 'station', { exec: failing, manifest: PINNED });
  await finishPiece(base, piece2, SONG, brief(), { exec: failing, manifest: PINNED, expression: '/studio/notes_expression.py' });
  assert.deepEqual(JSON.parse(await readFile(path.join(piece2, 'song.json'), 'utf8')), SONG);
});
