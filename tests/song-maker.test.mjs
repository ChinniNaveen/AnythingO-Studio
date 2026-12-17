import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SONG_SEEDS, flReadme, levels, lyricChecks, lyricParts, masterArgs, masterChain, parseLoudnorm, parseMeter, shareWords, songRequest, songTags, tempoKeyTag, trimPlan, voiceMeasure } from '../src/song-maker.mjs';
import { makeSong } from '../electron/song-maker.mjs';
import { LIBRARY_FILE, readLibrary, setVerdict } from '../electron/sound-studio.mjs';
import { cueRequest, musicGraph } from '../electron/film-music.mjs';

const LYRIC = `[verse]
Rain taps the glass at half past nine
Your cup still waits beside my line
[pre-chorus]
I leave the porch light on for you
[chorus]
Come back like the rain
Knock soft on my window again
I left the light on, say my name
Come back like the rain
[post-chorus]
Oh oh, like the rain
[verse]
Your coat still hangs behind the door
The floor still creaks where you stood before
[chorus]
Come back like the rain
Knock soft on my window again
[bridge]
I never told you I was scared of the quiet`;

test('a song asks for a title and a tagged lyric, and makes takes with seeds 98 and 41 by default', () => {
  assert.throws(() => songRequest({ lyrics: LYRIC }), /title/);
  assert.throws(() => songRequest({ title: 'Rain', lyrics: 'too short' }), /lyric first/);
  assert.throws(() => songRequest({ title: 'Rain', lyrics: 'word '.repeat(30) }), /tags/);
  assert.throws(() => songRequest({ title: 'Rain', lyrics: LYRIC, seconds: 20 }), /60 to 240/);
  const song = songRequest({ title: 'Like the Rain', lyrics: LYRIC, emotion: 'bittersweet longing', language: 'te', key: 'nope' });
  assert.deepEqual(song.seeds, SONG_SEEDS);
  assert.deepEqual(SONG_SEEDS, [98, 41]);
  assert.equal(song.language, 'te');
  assert.equal(song.key, 'D minor');
  assert.equal(song.bpm, 98);
  assert.equal(song.seconds, 180);
  assert.match(songTags(song), /bittersweet longing$/);
  assert.deepEqual(songRequest({ title: 'X', lyrics: LYRIC, seeds: [7, 7, 'a', 3, 4, 5, 6] }).seeds, [7, 3, 4, 5]);
});

test('the lyric checks follow lyric-craft: parts, the title in the chorus, a post-chorus, a bridge, no clichés, sung to "you"', () => {
  assert.deepEqual(lyricParts('[Verse 1]\na\n[Post Chorus]\nb').map((p) => p.tag), ['verse', 'post-chorus']);
  const good = lyricChecks(LYRIC, { title: 'Like the Rain' });
  assert.equal(good.passed, true, JSON.stringify(good.checks.filter((c) => !c.ok)));
  const bad = lyricChecks('[verse]\nYou wash away the pain with your heart of gold and this line is far too long to sing well at all\n[chorus]\nSomething else', { title: 'Like the Rain' });
  assert.equal(bad.passed, false);
  const byId = Object.fromEntries(bad.checks.map((c) => [c.id, c]));
  assert.equal(byId.title.ok, false);
  assert.equal(byId['chorus-returns'].ok, false);
  assert.equal(byId.bridge.ok, false);
  assert.match(byId.cliches.text, /wash away the pain.*heart of gold/);
  assert.equal(byId['short-lines'].ok, false);
  // Telugu words are always for Naveen to write or check; that ask never blocks.
  const telugu = lyricChecks(LYRIC, { title: 'Like the Rain', language: 'te' });
  assert.equal(telugu.checks.find((c) => c.id === 'own-words').ask, true);
  assert.equal(telugu.passed, true);
});

test('the finish step trims the intro by whole bars so the voice lands near 3 s (Like the Rain: 7.347 s at 98 BPM)', () => {
  const mix = Array(360).fill(-12);
  const vocal = [...Array(20).fill(-60), ...Array(300).fill(-18), ...Array(40).fill(-70)];
  const measured = voiceMeasure(mix, vocal);
  assert.equal(measured.voiceAt, 10);
  assert.equal(measured.musicEnd, 180);
  assert.ok(measured.share > 0.8 && measured.share < 0.85);
  const plan = trimPlan({ ...measured, length: 188, bpm: 98 });
  assert.equal(plan.start, 7.347);
  assert.equal(plan.voiceAt, 2.7);
  assert.equal(plan.end, 180.5);
  assert.equal(trimPlan({ voiceAt: -1, musicEnd: 50, length: 60, bpm: 98 }).start, 0);
  assert.equal(trimPlan({ voiceAt: 1.5, musicEnd: 50, length: 60, bpm: 98 }).start, 0);
  const chain = masterChain(plan);
  assert.match(chain, /^atrim=7\.347:180\.500,asetpts/);
  assert.match(chain, /afade=t=out:st=169\.15:d=4$/);
  const m = parseLoudnorm('junk\n{\n"input_i" : "-9.1",\n"input_tp" : "0.2",\n"input_lra" : "5",\n"input_thresh" : "-19",\n"target_offset" : "0.1"\n}');
  const args = masterArgs('raw.flac', chain, m, 'out.wav');
  assert.ok(args.includes('pcm_s24le') && args.includes('48000') && args.includes('-map_metadata'));
  assert.match(args[args.indexOf('-af') + 1], /loudnorm=I=-14:TP=-1\.2.*measured_I=-9\.1.*alimiter=limit=0\.87/);
  assert.throws(() => parseLoudnorm('nothing'), /loudness/);
  assert.deepEqual(parseMeter('I: -20.0 LUFS\n ... I:   -14.1 LUFS\n Peak:  -1.2 dBFS'), { lufs: -14.1, peak: -1.2 });
  assert.equal(levels(new Float32Array(8).fill(0.5), 4, 1).length, 2);
});

test('voice share is shown against the range of Naveen\'s picks (55 to 75%)', () => {
  assert.match(shareWords(0.64), /64% \(in the range/);
  assert.match(shareWords(0.81), /more than your picks/);
  assert.match(shareWords(0.4), /less than your picks/);
  assert.equal(shareWords(0), '');
  assert.equal(tempoKeyTag(98, 'D minor'), '98bpm_D-minor');
});

test('ACE-Step is asked in the song\'s language and keeps a song take as FLAC; cues stay English MP3', () => {
  const cue = cueRequest({ seconds: 30, language: 'te' });
  assert.equal(cue.language, 'te');
  assert.equal(cueRequest({ seconds: 30, language: 'xx' }).language, 'en');
  const song = musicGraph(cue, 'p', 'flac');
  assert.equal(song[94].inputs.language, 'te');
  assert.deepEqual(song[107].inputs, { audio: ['18', 0], filename_prefix: 'p', format: 'flac' });
  const plain = musicGraph(cueRequest({ seconds: 30 }), 'p');
  assert.equal(plain[94].inputs.language, 'en');
  assert.equal(plain[107].inputs.format, 'mp3');
});

const fakeTools = (calls, { stems = true } = {}) => ({
  aceStepRaw: async (cue, file) => { calls.push({ ace: cue }); await writeFile(file, 'flac'); },
  stems: stems ? async (song, dir) => {
    calls.push({ stems: song });
    const found = {};
    for (const name of ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other']) { found[name] = path.join(path.dirname(song), `${name}.flac`); await writeFile(found[name], 's'); }
    return found;
  } : null,
  midi: stems ? async (files, dir) => { calls.push({ midi: files.map((f) => path.basename(f)) }); return files.map((f) => path.join(dir, path.basename(f).replace(/\.wav$/, '.mid'))); } : null,
  // 188 s at 8 kHz: the mix plays throughout; the separated voice comes in at 10 s.
  pcm: async (file, rate) => {
    const voice = /vocals/.test(file);
    const out = new Float32Array(188 * rate);
    for (let i = 0; i < out.length; i += 1) out[i] = voice ? (i >= 10 * rate && i < 180 * rate ? 0.12 : 0) : (i < 180 * rate ? 0.25 : 0);
    return out;
  },
  ffmpeg: async (args) => {
    calls.push({ ffmpeg: args });
    const out = args[args.length - 1];
    if (out === '-') return { stderr: args.join(' ').includes('ebur128') ? 'I: -14.0 LUFS\nPeak: -1.1 dBFS' : '{ "input_i": "-10", "input_tp": "0", "input_lra": "6", "input_thresh": "-20", "target_offset": "0" }' };
    await writeFile(out, 'x');
    return { stderr: '' };
  },
  seconds: async () => 188,
});

test('making a song: two takes, each trimmed, mastered to 48 kHz / 24-bit WAV + FLAC + MP3, with stems, MIDI and an FL Studio note', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'flows-song-'));
  try {
    const calls = [];
    const progress = [];
    const { items, folder } = await makeSong(dir, { title: 'Like the Rain', lyrics: LYRIC, emotion: 'bittersweet longing', bpm: 98, key: 'D minor' }, { ...fakeTools(calls), onProgress: (t) => progress.push(t) });
    assert.equal(items.length, 2);
    assert.deepEqual(calls.filter((c) => c.ace).map((c) => c.ace.seed), [98, 41]);
    assert.equal(calls.find((c) => c.ace).ace.language, 'en');
    assert.equal(path.basename(folder), 'Like-the-Rain-song-v001');
    const [a] = items;
    assert.equal(a.song.take, 'A');
    assert.equal(a.song.voiceAt, 2.7);
    assert.equal(a.song.lufs, -14);
    assert.match(path.basename(a.song.wav), /^Like-the-Rain_take-A_98bpm_D-minor_master\.wav$/);
    assert.match(path.basename(a.song.flac), /_master\.flac$/);
    assert.match(path.basename(a.file), /\.mp3$/);
    assert.equal(a.parts.filter((p) => p.endsWith('.wav')).length, 6);
    assert.equal(a.parts.filter((p) => p.endsWith('.mid')).length, 5, 'no MIDI from the drums');
    assert.ok(!calls.find((c) => c.midi).midi.some((f) => /drums/.test(f)));
    const trims = calls.filter((c) => c.ffmpeg && c.ffmpeg.join(' ').includes('atrim=7.347:180.500'));
    assert.ok(trims.length >= 8, 'master, measure and all six stems use the same trim');
    const note = await readFile(path.join(a.folder, 'FOR-FL-STUDIO.txt'), 'utf8');
    assert.match(note, /98 BPM/);
    assert.match(note, /voice starts at 2\.7 s/);
    assert.match(note, /Stems .*_vocals\.wav/);
    assert.match(note, /MIT/);
    const saved = JSON.parse(await readFile(path.join(dir, LIBRARY_FILE), 'utf8'));
    assert.equal(saved.items.length, 2);
    assert.ok(progress.some((t) => /Take B of 2/.test(t)));
    // A second song with the same title never overwrites the first.
    const again = await makeSong(dir, { title: 'Like the Rain', lyrics: LYRIC, seeds: [7] }, fakeTools([]));
    assert.equal(path.basename(again.folder), 'Like-the-Rain-song-v002');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('without Demucs on the PC a song is still mastered, untrimmed, and the note says why there are no stems', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'flows-song-'));
  try {
    const calls = [];
    const { items } = await makeSong(dir, { title: 'Paper Boats', lyrics: LYRIC, seeds: [98] }, fakeTools(calls, { stems: false }));
    assert.equal(items[0].song.voiceAt, -1);
    assert.deepEqual(items[0].parts, []);
    assert.ok(calls.some((c) => c.ffmpeg?.join(' ').includes('atrim=0.000:180.500')));
    assert.match(await readFile(path.join(items[0].folder, 'FOR-FL-STUDIO.txt'), 'utf8'), /No stems/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('Stop between takes stops the song', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'flows-song-'));
  try {
    let stop = false;
    const tools = fakeTools([]);
    await assert.rejects(makeSong(dir, { title: 'Stop Me', lyrics: LYRIC }, { ...tools, aceStepRaw: async (cue, file) => { await tools.aceStepRaw(cue, file); stop = true; }, stopped: () => stop }), /Stopped/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('a verdict is kept with the piece, can be changed or taken away, and only known verdicts are saved', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'flows-song-'));
  try {
    await writeFile(path.join(dir, LIBRARY_FILE), JSON.stringify({ items: [{ id: 'a', kind: 'music', file: path.join(dir, 'a.mp3') }, { id: 'b', kind: 'music', file: path.join(dir, 'b.mp3') }] }));
    let lib = await setVerdict(dir, { id: 'a', verdict: 'love', note: '  super   I like it ' });
    assert.equal(lib.items[0].verdict, 'love');
    assert.equal(lib.items[0].note, 'super I like it');
    assert.equal(lib.items[1].verdict, undefined);
    lib = await setVerdict(dir, { id: 'a', verdict: 'good' });
    assert.equal(lib.items[0].verdict, 'good');
    assert.equal(lib.items[0].note, undefined);
    lib = await setVerdict(dir, { id: 'a', verdict: '' });
    assert.equal(lib.items[0].verdict, undefined);
    await assert.rejects(setVerdict(dir, { id: 'a', verdict: 'meh' }), /Love it, Good or Not this one/);
    await assert.rejects(setVerdict(dir, { id: 'zzz', verdict: 'good' }), /no longer in your list/);
    assert.equal((await readLibrary(dir)).items.length, 2);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('the FL Studio note names the tempo, the key, the files and the licences', () => {
  const note = flReadme({ title: 'T', take: 'B', seed: 41, bpm: 90, key: 'E minor', seconds: 170.2, master: 'm.wav', flac: 'm.flac', stems: ['s.wav'], midi: ['s.mid'], voiceAt: 3.1, share: 0.66, lufs: -14, peak: -1.1 });
  for (const want of [/take B \(seed 41\)/, /90 BPM/, /E minor/, /m\.wav/, /s\.mid/, /in the range of your picks/, /Apache-2\.0/, /synthetic content/]) assert.match(note, want);
});
