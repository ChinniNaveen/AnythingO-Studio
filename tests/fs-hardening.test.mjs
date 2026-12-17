// Phase 1 P0/P1 filesystem reliability, concurrency, corruption recovery, Windows edge cases & security tests.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createRequire } from 'node:module';

import { exportCut, filterPath } from '../electron/cut-render.mjs';
import { removeInstrument, setBanks } from '../electron/music-instruments.mjs';
import { readProjectFile, writeProject } from '../electron/project-store.mjs';
import { bringMedia } from '../electron/film-media.mjs';
import { mergeBoardNotes, readFilmBoard, saveBoardNotes, saveLook, updateFilmDetails } from '../electron/film-board.mjs';
import { chooseMusic, placeCue, readMusic } from '../electron/film-music.mjs';
import { createCutTools } from '../electron/cut-tools.mjs';
import { deleteChat, listChats, loadChat, saveChat } from '../electron/chat-history.mjs';
import { LIBRARY_FILE, addLibraryItem, readLibrary, setVerdict } from '../electron/sound-studio.mjs';
import { NARRATORS_FILE, readNarrators, tagNarrator } from '../electron/narrate.mjs';
import { concatClips, runScene } from '../electron/film-scene.mjs';
import { exportFilm, scriptedArgs } from '../electron/film-export.mjs';
import { saveLastFrame } from '../electron/last-frame.mjs';
import { keepOutputs } from '../electron/project-outputs.mjs';
import { openFilmStudioScene, saveFilmStudioScene } from '../electron/film-studio.mjs';
import { undoStill } from '../electron/stills-watch.mjs';
import { renderSong, skillPaths } from '../electron/music-skill.mjs';
import { codexHasStudio, withStudio } from '../electron/agent-connect.mjs';
import { createFilm } from '../electron/film-new.mjs';
import { motionName } from '../electron/motion-render.mjs';
import { safe as photorealSafe } from '../electron/photoreal.mjs';
import { edit, newCut } from '../src/cut-model.mjs';
import { presetPlan } from '../src/cut-presets.mjs';
import { projectDocument } from '../src/project-file.mjs';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('..', import.meta.url));
const FFMPEG = path.join(root, 'node_modules', 'ffmpeg-static', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
const hasFfmpeg = existsSync(FFMPEG);
const tempDir = (prefix = 'fs-hard-') => mkdtemp(path.join(tmpdir(), prefix));

test('cut-render writes loudness fixed.mp4 beside part (never os.tmpdir) and escapes apostrophes in filterPath', async (t) => {
  assert.ok(filterPath("C:\\Users\\O'Brien\\font's.ttf").includes("'\\\\\\''"));
  const dir = await tempDir();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const clip = path.join(dir, 'clip.mp4');
  await writeFile(clip, 'x');
  const out = path.join(dir, 'out.mp4');
  let cut = newCut({ width: 320, height: 180 });
  cut = edit(cut, { command: 'addItem', lane: 'video', start: 0, path: clip, length: 2 }, { media: { [clip]: { seconds: 2, audio: true, video: true } } }).cut;
  let peakChecks = 0;
  const writtenOutputs = [];
  const ffmpeg = async (args) => {
    const target = args.at(-1);
    if (args.includes('ebur128=peak=true:framelog=quiet')) {
      peakChecks += 1;
      return `Summary:\n  True peak:\n    Peak: ${peakChecks === 1 ? '-0.5' : '-2.0'} dBFS`;
    }
    if (target === '-') return '{"input_i":"-16","input_tp":"-1","input_lra":"3","input_thresh":"-26","target_offset":"0"}';
    writtenOutputs.push(target);
    await writeFile(target, 'mp4-bytes');
    return '';
  };
  await exportCut(cut, out, () => {}, { ffmpeg, fontFile: () => 'font.ttf' }, { plan: presetPlan(cut, 'shorts') });
  const fixedPath = writtenOutputs.find((p) => /\.fixed\.mp4$/i.test(p));
  assert.ok(fixedPath, 'loudness peak-fix writes a .fixed.mp4 file');
  assert.equal(path.dirname(fixedPath), dir, 'fixed.mp4 is written beside part, NOT in os.tmpdir()');
  assert.equal(existsSync(out), true);
  assert.equal(existsSync(fixedPath), false, 'fixed.mp4 is renamed away');
});

test('music-instruments blocks path traversal in removeInstrument and uses case-insensitive cleanup on Windows', async (t) => {
  const base = await tempDir('instr-sec-');
  t.after(() => rm(base, { recursive: true, force: true }));
  const victim = path.join(base, 'victim.sf2');
  await writeFile(victim, 'important');
  const paths = skillPaths(base);
  await mkdir(path.join(paths.runtime, 'mine'), { recursive: true });
  await writeFile(paths.config, JSON.stringify({ soundfonts: {} }));

  for (const bad of ['my_/../../victim', 'my_\\..\\..\\victim', 'my_foo/bar', 'my_UPPER', 'my_a..b', 'my_']) {
    await assert.rejects(removeInstrument(base, bad), /Only your own instruments/);
  }
  assert.equal(existsSync(victim), true, 'external .sf2 file was NOT deleted');

  // Case-insensitive cleanup check on win32.
  const oldBank = path.join(paths.runtime, 'build', 'old_bank.sf2');
  await mkdir(path.dirname(oldBank), { recursive: true });
  await writeFile(oldBank, 'old');
  const mismatchedCase = process.platform === 'win32'
    ? oldBank[0].toLowerCase() + oldBank.slice(1).replace('\\build\\', '\\BUILD\\')
    : oldBank;
  await writeFile(paths.config, JSON.stringify({ soundfonts: { vsco: { path: mismatchedCase } } }));
  const table = '| Bank | What | Licence |\n| `vsco` | strings | CC0 |\n| `cello` | cello | CC0 |\n';
  await mkdir(path.join(paths.skill, 'references'), { recursive: true });
  await mkdir(path.join(paths.skill, 'scripts'), { recursive: true });
  await mkdir(path.dirname(paths.python), { recursive: true });
  await writeFile(path.join(paths.skill, 'references', 'soundbanks.md'), table);
  await writeFile(path.join(paths.skill, 'scripts', 'studio.py'), 'x');
  await writeFile(paths.python, '');
  await writeFile(paths.done, JSON.stringify({ commit: 'a', doctor: 'PASS', usedBytes: 1 }));
  const { createHash } = await import('node:crypto');
  const sha = (s) => createHash('sha256').update(s).digest('hex');
  const manifest = { commit: 'a', files: { 'references/soundbanks.md': sha(table), 'scripts/studio.py': sha('x') } };
  const exec = async (_file, args) => {
    if (args.some((a) => a.endsWith('fetch_soundbanks.py'))) {
      await writeFile(args[args.indexOf('--output') + 1], JSON.stringify({ soundfonts: { cello: { path: path.join(paths.runtime, 'build', 'cello.sf2') } } }));
      return { code: 0, stdout: '', stderr: '' };
    }
    return { code: 0, stdout: 'PASS', stderr: '' };
  };
  await setBanks(base, ['cello'], { exec, manifest });
  assert.equal(existsSync(oldBank), false, 'removed soundbank cleaned up even with Windows path casing differences');
});

test('project-store serializes concurrent saves, sanitizes reserved names, and blocks symlink escapes on read', async (t) => {
  const dir = await tempDir('proj-store-');
  t.after(() => rm(dir, { recursive: true, force: true }));
  const projDir = path.join(dir, 'proj');
  const outside = path.join(dir, 'outside');
  await mkdir(projDir, { recursive: true });
  await mkdir(outside, { recursive: true });
  await writeFile(path.join(outside, 'secret.flow'), JSON.stringify({ name: 'Secret', nodes: [], edges: [] }));
  const file = path.join(projDir, 'My.anythingo');

  // Reserved device name workflow is safely neutralized.
  const first = await writeProject(file, projectDocument({ name: 'My', workflows: [{ name: 'CON', nodes: [], edges: [] }] }));
  assert.ok(!/^flows\\con\.flow$/i.test(first.workflows[0]), `CON workflow must not be CON.flow, got ${first.workflows[0]}`);

  // 15 concurrent saves never corrupt .anythingo or leave temp files.
  await Promise.all(Array.from({ length: 15 }, (_, i) =>
    writeProject(file, projectDocument({ name: 'My', workflows: [{ name: `Tab ${i}`, file: first.workflows[0], nodes: [], edges: [] }] })),
  ));
  const index = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(index.version, 2);
  assert.ok(!(await readdir(projDir)).some((f) => f.endsWith('.saving') || f.endsWith('.tmp')));

  // Symlink/junction escape in flows/ is blocked by realpath containment.
  await symlink(outside, path.join(projDir, 'flows', 'escape'), process.platform === 'win32' ? 'junction' : 'dir');
  index.workflows.push({ name: 'Sneaky', file: 'flows\\escape\\secret.flow' });
  await writeFile(file, JSON.stringify(index, null, 2));
  const loaded = await readProjectFile(file);
  assert.ok(loaded.missing.some((m) => m.name === 'Sneaky' && m.why === 'not inside the project folder'));
  assert.ok(!loaded.workflows.some((w) => w.name === 'Secret'));
});

test('bringMedia checks content hash before reusing a same-name same-size file', async (t) => {
  const dir = await tempDir('film-media-hash-');
  t.after(() => rm(dir, { recursive: true, force: true }));
  const film = path.join(dir, 'film');
  const srcA = path.join(dir, 'srcA');
  const srcB = path.join(dir, 'srcB');
  await mkdir(film, { recursive: true });
  await mkdir(srcA, { recursive: true });
  await mkdir(srcB, { recursive: true });

  const fileA = path.join(srcA, 'take.wav');
  const fileB = path.join(srcB, 'take.wav');
  await writeFile(fileA, 'AAAA1111'); // 8 bytes
  await writeFile(fileB, 'BBBB2222'); // DIFFERENT content, EXACT SAME 8 bytes!

  const r1 = await bringMedia(film, [fileA]);
  assert.equal(r1.files[0].copied, true);
  assert.equal(path.basename(r1.files[0].file), 'take.wav');

  // Same content again -> reused!
  const r1Again = await bringMedia(film, [fileA]);
  assert.equal(r1Again.files[0].copied, false);
  assert.equal(path.basename(r1Again.files[0].file), 'take.wav');

  // Different content with same basename and exact same byte size -> MUST NOT substitute!
  const r2 = await bringMedia(film, [fileB]);
  assert.equal(r2.files[0].copied, true, 'different content with same size must be copied, not silently substituted');
  assert.equal(path.basename(r2.files[0].file), 'take 2.wav');
  assert.equal(await readFile(r2.files[0].file, 'utf8'), 'BBBB2222');
  assert.equal(await readFile(r1.files[0].file, 'utf8'), 'AAAA1111');
});

test('film-board escapes regex metacharacters in character names and recovers corrupt JSON from .prev', async (t) => {
  const dir = await tempDir('board-hard-');
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(path.join(dir, 'flows-storyboard.json'), JSON.stringify({
    scenes: [{ scene: '1', title: 'Lab' }],
    shots: [{ id: '1.1', number: '1.1', scene: '1', title: 'Test', characters: 'R2-D2 (damaged), C++', lines: [] }],
    cast: [{ name: 'R2-D2 (damaged)' }, { name: 'C++' }, { name: 'Bot [1]' }],
    sets: [],
  }));
  const board = await readFilmBoard(dir);
  assert.deepEqual(board.cast.find((c) => c.name === 'R2-D2 (damaged)').scenes, ['1']);
  assert.deepEqual(board.cast.find((c) => c.name === 'C++').scenes, ['1']);

  // FilmBoard.jsx escapes regex metacharacters in person filter.
  const jsx = await readFile(path.join(root, 'src', 'FilmBoard.jsx'), 'utf8');
  assert.doesNotMatch(jsx, /new RegExp\(`\\\\b\$\{person\}`/);

  // Backup recovery for flows-board.json and flows-film-details.json.
  await saveBoardNotes(dir, { shots: { '1.1': { mark: 'OK', note: 'keep' } } });
  await saveBoardNotes(dir, { shots: { '1.1': { mark: 'REDO', note: 'second' } } });
  await writeFile(path.join(dir, 'flows-board.json'), '{broken');
  const recoveredBoard = await readFilmBoard(dir);
  assert.equal(recoveredBoard.shots[0].note, 'keep', 'flows-board.json recovered from flows-board.prev.json');

  // Unrecoverable corrupt flows-board.json refuses to wipe on mergeBoardNotes.
  await rm(path.join(dir, 'flows-board.prev.json'), { force: true });
  await writeFile(path.join(dir, 'flows-board.json'), '{totally-broken');
  await assert.rejects(mergeBoardNotes(dir, { shots: { '1.1': { note: 'new' } } }), /could not be read/i);

  // flows-film-details.json creates .prev.json and recovers when primary corrupts.
  await updateFilmDetails(dir, { description: 'First version' });
  await updateFilmDetails(dir, { description: 'Second version' });
  await writeFile(path.join(dir, 'flows-film-details.json'), '{corrupt');
  const afterDetails = await updateFilmDetails(dir, { objects: 'A lantern' });
  assert.equal(afterDetails.description, 'First version', 'recovered prior film details from .prev.json');
  assert.equal(afterDetails.objectsText, 'A lantern');

  // saveLook recovers corrupt bible.json from bible.prev.json.
  const bibleFile = path.join(dir, '01-story', 'bible.json');
  await mkdir(path.dirname(bibleFile), { recursive: true });
  await writeFile(bibleFile, JSON.stringify({ characters: { a: { name: 'A' } }, look: 'v1' }));
  await saveLook(bibleFile, { style: 'v2' });
  await writeFile(bibleFile, '{corrupt');
  const savedLook = await saveLook(bibleFile, { style: 'v3' });
  assert.equal(savedLook.style, 'v3');
  assert.deepEqual(JSON.parse(await readFile(bibleFile, 'utf8')).characters, { a: { name: 'A' } });
});

test('film-music, sound-studio, narrate, cut-tools, and chat-history recover from .prev and refuse silent wipe', async (t) => {
  const dir = await tempDir('json-stores-');
  t.after(() => rm(dir, { recursive: true, force: true }));

  // 1. film-music: corrupt without backup refuses silent wipe; corrupt WITH backup recovers!
  const musicFile = path.join(dir, 'flows-music.json');
  const prevMusic = path.join(dir, 'flows-music.prev.json');
  const cueFile = path.join(dir, 'cue.mp3');
  await writeFile(cueFile, 'mp3');
  await writeFile(prevMusic, JSON.stringify({ style: 'piano', chosen: cueFile, cues: [{ id: 'c1', file: cueFile }], placed: [] }));
  await writeFile(musicFile, '{corrupt');
  assert.equal((await readMusic(dir)).chosen, cueFile, 'readMusic recovers from .prev.json');
  await rm(prevMusic, { force: true });
  await writeFile(musicFile, '{corrupt');
  await assert.rejects(chooseMusic(dir, ''), /could not be read/i);
  await assert.rejects(placeCue(dir, { file: cueFile }), /could not be read/i);

  // 2. sound-studio: recovers from .prev.json and refuses to wipe on corrupt without backup.
  const soundDir = path.join(dir, 'sounds');
  await mkdir(soundDir, { recursive: true });
  const track = path.join(soundDir, 'a.mp3');
  await writeFile(track, 'mp3');
  await addLibraryItem(soundDir, { id: 'm1', kind: 'music', name: 'One', file: track });
  await addLibraryItem(soundDir, { id: 'm2', kind: 'music', name: 'Two', file: track });
  await writeFile(path.join(soundDir, LIBRARY_FILE), '{corrupt');
  assert.equal((await readLibrary(soundDir)).items.length, 1, 'sound library recovered from .prev.json');
  await rm(path.join(soundDir, 'flows-sound-library.prev.json'), { force: true });
  await writeFile(path.join(soundDir, LIBRARY_FILE), '{corrupt');
  await assert.rejects(setVerdict(soundDir, { id: 'm1', verdict: 'love' }), /could not be read/i);

  // 3. narrate: recovers from .prev.json and refuses to wipe on corrupt without backup.
  const narDir = path.join(dir, 'narrators');
  await mkdir(narDir, { recursive: true });
  const calm = path.join(narDir, 'calm.wav');
  await writeFile(calm, 'wav');
  await writeFile(path.join(narDir, 'flows-narrators.prev.json'), JSON.stringify({ narrators: [{ id: 'n1', name: 'Aria', calm }] }));
  await writeFile(path.join(narDir, NARRATORS_FILE), '{corrupt');
  assert.equal((await readNarrators(narDir)).narrators[0].name, 'Aria');
  await rm(path.join(narDir, 'flows-narrators.prev.json'), { force: true });
  await writeFile(path.join(narDir, NARRATORS_FILE), '{corrupt');
  await assert.rejects(tagNarrator(narDir, 'Aria', { age: 'young' }), /could not be read/i);

  // 4. cut-tools: recovers .cut.json from .cut.prev.json, sanitizes reserved names, cleans up cut_wave .raw on failure.
  const filmDir = path.join(dir, 'film');
  await mkdir(filmDir, { recursive: true });
  const wav = path.join(filmDir, 's.wav');
  await writeFile(wav, 'wav');
  const tools = createCutTools({
    filmRoot: () => filmDir,
    extraRoots: async () => [],
    info: async () => ({ seconds: 2, audio: true, video: false }),
    ffmpeg: async () => { throw new Error('ffmpeg boom'); },
    fontFile: () => 'f',
    readBoard: async () => ({ shots: [] }),
  });
  const conCut = await tools.run('cut_new', { name: 'CON' });
  assert.notEqual(conCut.cut.toUpperCase(), 'CON', 'CON cut name is neutralized');
  await tools.run('cut_edit', { cut: conCut.cut, edit: { command: 'addItem', lane: 'sound', start: 0, path: wav } });
  await writeFile(conCut.file, '{corrupt');
  const recoveredCut = await tools.run('cut_read', { cut: conCut.cut });
  assert.equal(recoveredCut.cut, conCut.cut, '.cut.json recovered from .cut.prev.json');
  await assert.rejects(tools.person('cut_wave', { path: wav }), /ffmpeg boom/);
  const cacheFiles = await readdir(path.join(filmDir, '07-export', '.cut-cache')).catch(() => []);
  assert.ok(!cacheFiles.some((f) => f.endsWith('.raw')), 'cut_wave cleans up .raw temp file in finally');

  // 5. chat-history: recovers from .prev.json and deleteChat removes backup too.
  const chatDir = path.join(dir, '_chats');
  await saveChat(chatDir, { id: 'chat01-0001', items: [{ kind: 'you', text: 'first' }] }, 10);
  await saveChat(chatDir, { id: 'chat01-0001', items: [{ kind: 'you', text: 'second' }] }, 20);
  await writeFile(path.join(chatDir, 'chat01-0001.json'), '{corrupt');
  assert.equal((await loadChat(chatDir, 'chat01-0001')).title, 'first');
  assert.equal((await listChats(chatDir)).length, 1);
  await deleteChat(chatDir, 'chat01-0001');
  assert.equal(existsSync(path.join(chatDir, 'chat01-0001.prev.json')), false);
});

test('film-scene moves single clips without 2x copy, film-export cleans failed partials & scripts long graphs, last-frame handles apostrophes', async (t) => {
  const dir = await tempDir("o'brien-film-");
  t.after(() => rm(dir, { recursive: true, force: true }));

  // 1. film-scene single-clip move (no leftover -clip-1.mp4 duplicate).
  const film = path.join(dir, 'film');
  await mkdir(film, { recursive: true });
  const startPic = path.join(film, 'start.png');
  await writeFile(startPic, 'png');
  await writeFile(path.join(film, 'flows-storyboard.json'), JSON.stringify({
    scenes: [{ scene: '1', title: 'One' }],
    cast: [],
    shots: [{ id: '1.1', number: '1.1', scene: '1', title: 'Solo', action: 'Walks.', start: startPic, lines: [] }],
  }));
  const template = JSON.parse(await readFile(path.join(root, 'src', 'video-graph.json'), 'utf8'));
  const fetcher = async (url, opts) => {
    if (url.endsWith('/prompt')) return { ok: true, json: async () => ({ prompt_id: '1' }) };
    return { ok: true, json: async () => ({ 1: { status: { completed: true }, outputs: { 1: { videos: [{ filename: 'c1.mp4', subfolder: '', type: 'output' }] } } } }) };
  };
  await runScene(film, '1', 'videos', {
    fetcher, base: 'http://127.0.0.1:8188', pollMs: 1, template,
    upload: async () => ({ filename: 'start.png', subfolder: '', type: 'input' }),
    save: async (_u, f) => { await writeFile(f, 'video-bytes'); return f; },
    join: async () => { throw new Error('single clip should not call join'); },
  });
  const shotDir = path.join(film, '06-video', 'flow-shots', '1.1');
  const shotFiles = await readdir(shotDir);
  assert.ok(shotFiles.some((f) => f.endsWith('-1080p32.mp4')));
  assert.ok(!shotFiles.some((f) => f.includes('-clip-1.mp4')), 'single clip moved via safeRename, no 2x duplicate left');

  // concatClips escapes apostrophes in list file.
  const concatList = path.join(dir, 'concat-list.txt');
  const clipWithQuote = path.join(dir, "clip's.mp4");
  await writeFile(clipWithQuote, 'x');
  await assert.rejects(concatClips('nonexistent-ffmpeg-binary-xyz')([clipWithQuote], concatList, path.join(dir, 'out.mp4')));
  assert.ok((await readFile(concatList, 'utf8')).includes("'\\''"));

  // 2. film-export: scriptedArgs switches to -filter_complex_script, and failed export cleans partial MP4 & preview dir.
  const longGraph = 'a'.repeat(5000);
  const scripted = await scriptedArgs(['-i', 'a.mp4', '-filter_complex', longGraph, 'out.mp4'], dir, 4000);
  assert.ok(scripted.includes('-filter_complex_script'));
  assert.ok(!scripted.includes('-filter_complex'));

  const exportFilmDir = path.join(dir, 'exp-film');
  await mkdir(exportFilmDir, { recursive: true });
  const c1 = path.join(exportFilmDir, 'c1.mp4');
  await writeFile(c1, 'v');
  await writeFile(path.join(exportFilmDir, 'flows-storyboard.json'), JSON.stringify({
    scenes: [{ scene: '1', title: 'One' }], cast: [],
    shots: [{ id: '1.1', number: '1.1', scene: '1', title: 'S', picked: c1, takes: [{ file: c1 }], lines: [] }],
  }));
  let failedOut = '';
  await assert.rejects(exportFilm(exportFilmDir, { subtitles: false }, {
    info: async () => ({ seconds: 2, audio: false }),
    ffmpeg: async (args) => { failedOut = args.at(-1); await writeFile(failedOut, 'half-mp4'); throw new Error('boom'); },
  }), /boom/);
  assert.equal(existsSync(failedOut), false, 'failed non-preview export deletes partial MP4');

  let failedReview = '';
  await assert.rejects(exportFilm(exportFilmDir, { preview: true, subtitles: false }, {
    info: async () => ({ seconds: 2, audio: false }),
    ffmpeg: async (args) => { failedReview = args.at(-1); await writeFile(failedReview, 'half'); throw new Error('cancel'); },
  }), /cancel/);
  assert.equal(existsSync(path.dirname(failedReview)), false, 'failed preview export removes entire sound-review-* dir');

  // 3. last-frame with apostrophe in path (real ffmpeg).
  if (hasFfmpeg) {
    const clip = path.join(dir, "shot'1.mp4");
    execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=25:duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', clip]);
    const res = await saveLastFrame(clip, { ffmpeg: FFMPEG });
    assert.equal(existsSync(res.file), true);
  }
});

test('project-outputs cleans .part on failed download, film-studio & stills-watch handle Windows casing, music-skill replaces existing dirs, agent-connect preserves apostrophes', async (t) => {
  const dir = await tempDir('misc-hard-');
  t.after(() => rm(dir, { recursive: true, force: true }));

  // 1. project-outputs: failed download leaves no partial file in outputs/.
  const proj = path.join(dir, 'proj');
  await mkdir(proj, { recursive: true });
  const failingStream = new ReadableStream({
    start(c) { c.enqueue(new Uint8Array([1, 2, 3])); },
    pull() { throw new Error('network drop'); },
  });
  const kept = await keepOutputs(proj, 'CON', ['http://127.0.0.1:8188/view?filename=bad.png'], {
    fetch: async () => ({ ok: true, status: 200, headers: new Headers({ 'content-type': 'image/png' }), body: failingStream }),
  });
  assert.equal(kept.kept.length, 0);
  assert.equal(kept.skipped.length, 1);
  assert.ok(!path.basename(kept.folder).match(/^con$/i), 'workflow folder CON neutralized');
  const outFiles = await readdir(kept.folder).catch(() => []);
  assert.deepEqual(outFiles, [], 'no corrupt or .part file left after network drop');

  // 2. film-studio: Windows case-insensitive checkedFile + serialized saves.
  const film = path.join(dir, 'StudioFilm');
  await mkdir(film, { recursive: true });
  await updateFilmDetails(film, { filmName: 'Case Test', scene: { id: '1', title: 'Intro' } });
  const opened = await openFilmStudioScene(film, { sceneKey: '1' });
  await Promise.all([
    saveFilmStudioScene(film, opened.link, { ...opened.plan, title: 'One' }),
    saveFilmStudioScene(film, opened.link, { ...opened.plan, title: 'Two' }),
  ]);
  const altCaseFilm = process.platform === 'win32' ? film[0].toLowerCase() + film.slice(1) : film;
  const reopened = await openFilmStudioScene(altCaseFilm, { sceneId: opened.link.sceneId });
  assert.equal(reopened.plan.title, 'Two');

  // 3. stills-watch undoStill: handles Windows case differences.
  const stillFile = path.join(film, 'stills', '1.1.png');
  await mkdir(path.dirname(stillFile), { recursive: true });
  await writeFile(stillFile, 'png');
  await updateFilmDetails(film, { shotFrame: { id: '1.1', kind: 'start', file: stillFile } });
  const altStill = process.platform === 'win32' ? stillFile.toUpperCase() : stillFile;
  const undone = await undoStill(film, { shotId: '1.1', shot: '1.1', kind: 'start', name: '1.1.png', file: altStill, before: '' });
  assert.match(undone.did, /Took 1\.1\.png off shot 1\.1/);

  // 4. music-skill: safe directory replace when piece/midi and piece/stems already exist.
  const msBase = path.join(dir, 'ms-base');
  const msOut = path.join(dir, 'ms-out');
  const msPaths = skillPaths(msBase);
  await mkdir(path.join(msPaths.skill, 'scripts'), { recursive: true });
  await mkdir(path.dirname(msPaths.python), { recursive: true });
  await writeFile(path.join(msPaths.skill, 'scripts', 'studio.py'), 'x');
  await writeFile(msPaths.python, '');
  await writeFile(msPaths.config, '{}');
  await writeFile(msPaths.done, JSON.stringify({ commit: 'c', doctor: 'PASS', usedBytes: 1 }));
  const { createHash } = await import('node:crypto');
  const manifest = { commit: 'c', files: { 'scripts/studio.py': createHash('sha256').update('x').digest('hex') } };
  const song = { schema: 'music-production/v1', title: 'Test', clock: { bars: 2, meter: [4, 4], tempo: [[0, 80]] }, tracks: [{ id: 'p', role: 'lead', notes: [{ id: 'n1', on: 0, duration: 1, pitch: 60 }] }] };
  const made = await renderSong(msBase, msOut, song, {
    manifest,
    exec: async (_f, args) => {
      if (args.includes('render')) {
        const outDir = args[args.indexOf('--output') + 1];
        const pieceDir = path.dirname(outDir);
        // Pre-create existing midi/ and stems/ in pieceDir to trigger Windows directory-rename EPERM/EEXIST!
        await mkdir(path.join(pieceDir, 'midi'), { recursive: true });
        await writeFile(path.join(pieceDir, 'midi', 'old.mid'), 'old');
        await mkdir(path.join(outDir, 'midi'), { recursive: true });
        await writeFile(path.join(outDir, 'midi', 'new.mid'), 'new');
        await writeFile(path.join(outDir, 'preview.mp3'), 'mp3');
        await writeFile(path.join(outDir, 'master.wav'), 'wav');
      }
      return { code: 0, stdout: '', stderr: '' };
    },
  });
  assert.equal(await readFile(path.join(made.folder, 'midi', 'new.mid'), 'utf8'), 'new');

  // 5. agent-connect: preserves apostrophes in Windows paths with valid TOML double-quoted string.
  const quotedServer = "C:\\Users\\O'Brien\\AppData\\Local\\Programs\\flows\\mcp-server.mjs";
  const toml = withStudio('[desktop]\ntheme = "dark"\n', quotedServer);
  assert.ok(toml.includes("O'Brien"), 'apostrophe must not be stripped from path');
  assert.equal(codexHasStudio(toml, quotedServer), true);
  assert.equal(codexHasStudio(toml, quotedServer.replace("'", '')), false);

  // 6. Reserved filename sanitization across film-new, motion-render, photoreal.
  const createdFilm = await createFilm(dir, { storyboard: { name: 'CON', scenes: [], shots: [] }, sceneDetails: [], characters: [] });
  assert.ok(!/^con$/i.test(path.basename(createdFilm)), `film-new must neutralize CON, got ${createdFilm}`);
  assert.notEqual(motionName('CON').toUpperCase(), 'CON');
  assert.equal(motionName('...'), 'motion-short');
  assert.notEqual(photorealSafe('NUL').toUpperCase(), 'NUL');
  assert.equal(photorealSafe('..'), 'shot');
});

test('main.cjs hardens open-file, show-folder, photoreal cross-drive jail, models-folder-delete-old, single-clip download, and close handling', async (t) => {
  const dir = await tempDir('main-hard-');
  t.after(() => rm(dir, { recursive: true, force: true }));
  const pic = path.join(dir, 'ok.png');
  const exe = path.join(dir, 'bad.exe');
  await writeFile(pic, 'png');
  await writeFile(exe, 'mz');

  const mainPath = path.join(root, 'electron', 'main.cjs');
  const ipcMain = new EventEmitter();
  const handlers = new Map();
  ipcMain.handle = (name, fn) => handlers.set(name, fn);
  const opened = [];
  const revealed = [];
  class FakeWindow extends EventEmitter {
    constructor() {
      super();
      this.webContents = new EventEmitter();
      this.webContents.id = 11;
      this.webContents.send = () => {};
      this.webContents.setWindowOpenHandler = () => {};
      this.webContents.getURL = () => '';
      this.webContents.session = { setPermissionRequestHandler() {} };
    }
    setMenuBarVisibility() {}
    loadFile() {}
    loadURL() {}
    isDestroyed() { return false; }
    static fromWebContents() { return null; }
  }
  const fakeElectron = {
    app: { isPackaged: false, getPath: () => dir, setPath() {}, whenReady: () => Promise.resolve(), requestSingleInstanceLock: () => true, on() {}, quit() {} },
    BrowserWindow: FakeWindow,
    ipcMain,
    shell: {
      openPath: async (p) => { opened.push(p); return ''; },
      showItemInFolder: (p) => { revealed.push(p); },
    },
    dialog: { showMessageBox: async () => ({ response: 0 }) },
  };
  const safeFsMod = await import('../electron/safe-fs.mjs');
  const source = readFileSync(mainPath, 'utf8')
    .replace("import('./http.mjs')", 'Promise.resolve({})')
    .replace("import('./scene-plan.mjs')", 'Promise.resolve({})')
    .replace("import('./safe-fs.mjs')", 'Promise.resolve(__safeFs)');
  vm.runInNewContext(source, {
    require: (name) => name === 'electron' ? fakeElectron
      : name === './agent-bridge.cjs' ? { createAgentBridge: () => ({ resume: async () => {}, stop() {} }), spareFolder: () => '' }
      : name === './movie-editor.cjs' ? { registerMovieEditor() {} }
      : name === './plugin-catalog.cjs' ? {}
      : name === './plugins.cjs' ? { createPluginStore() {} }
      : name === './chatgpt-account.cjs' ? { createChatGptAccount() {} }
      : name === './google-account.cjs' ? { createGoogleAccount() {} }
      : name === './inline-images.cjs' ? { inlineLocalImages: (b) => b }
      : name === './context-menu.cjs' ? { attachContextMenu() {} }
      : name === './limiter.cjs' ? require('../electron/limiter.cjs')
      : require(name),
    __safeFs: safeFsMod,
    __dirname: path.dirname(mainPath),
    process, Buffer, setTimeout, clearTimeout,
  });
  await Promise.resolve();

  // open-file: allows .png, reveals .exe via showItemInFolder (NOT openPath!), rejects UNC.
  await handlers.get('open-file')({}, pic);
  assert.equal(opened.length, 1);
  await handlers.get('open-file')({}, exe);
  assert.equal(opened.length, 1, 'executables must NEVER be passed to shell.openPath');
  assert.equal(revealed.length, 1, 'executables are safely revealed in folder instead');
  const uncRes = await handlers.get('open-file')({}, '\\\\evil-server\\share\\file.png');
  assert.ok(uncRes && typeof uncRes === 'string', 'UNC path rejected');
  assert.equal(opened.length, 1);

  // show-folder rejects UNC paths.
  const uncDir = await handlers.get('show-folder')({}, '\\\\evil-server\\share');
  assert.match(uncDir, /not there|cannot be opened/i);

  // Static assertions for main.cjs + electron/ipc/*.mjs guards that depend on Electron runtime state.
  const { readAllMainSources } = await import('./helpers/temp-dir.mjs');
  const allMain = readAllMainSources(root);
  assert.match(allMain, /models-folder-delete-old[\s\S]{0,400}if \(state\.modelInstall\)[\s\S]{0,200}if \(modelRemoving\)/);
  assert.match(allMain, /async function stopFilmForClose\(\)[\s\S]{0,260}if \(!(?:fn\.)?ownComfy\(\)\) return;/);
  assert.match(allMain, /filmAsked = false;/);
  assert.match(allMain, /photoreal-depth[\s\S]{0,400}photorealBlend\(event, blendFile\)[\s\S]{0,400}nextFree\(/);
  assert.match(allMain, /photoreal-match[\s\S]{0,500}photorealBlend\(event, blendFile\)[\s\S]{0,400}nextFree\(/);
  assert.match(allMain, /photoreal-video[\s\S]{0,300}isInsideReal/);
  assert.match(allMain, /online-reference-video[\s\S]{0,300}isInsideReal/);
  assert.match(allMain, /local-reference-video[\s\S]{0,300}isInsideReal/);
  assert.match(allMain, /joinClipFiles[\s\S]{0,400}length === 1/);
});
