import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { flReadme } from '../src/song-maker.mjs';
import { flStudioNotes } from '../src/music-notes.mjs';

const TARGET_FILES = [
  'src/film-run.mjs',
  'src/FilmBoard.jsx',
  'src/PhotorealPanel.jsx',
  'src/LocalReferenceVideo.jsx',
  'src/CutEditor.jsx',
  'src/MusicInstruments.jsx',
  'src/music-notes.mjs',
  'src/song-maker.mjs',
  'src/ExecutionSettings.jsx',
  'src/HelpPage.jsx',
];

const shownCode = (src) => src
  .split(/\r?\n/)
  .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
  .map((line) => line.replace(/\s\/\/ .*$/, ''))
  .join('\n');

test('user-facing studio files avoid single-workstation GPU, single-DAW, and local drive assumptions', async () => {
  const forbidden = [
    /on a 12 GB graphics card/i,
    /In FL Studio 2026/,
    /D:\\+My Shorts/,
    /Unregister-ScheduledTask/,
    /Surya: young Indian/,
    /<code>anythingoflow<\/code>/,
  ];
  for (const rel of TARGET_FILES) {
    const raw = await readFile(new URL(`../${rel}`, import.meta.url), 'utf8');
    const code = shownCode(raw);
    for (const pattern of forbidden) {
      assert.doesNotMatch(code, pattern, `${rel} should not match ${pattern}`);
    }
  }
});

test('DAW export notes are generalized to any DAW while keeping compatibility terms', () => {
  const songNote = flReadme({
    title: 'Dawn',
    take: 'A',
    seed: 12,
    bpm: 118,
    key: 'A minor',
    seconds: 120,
    master: 'dawn.wav',
    flac: 'dawn.flac',
    stems: ['drums.wav'],
    midi: ['lead.mid'],
    lufs: -14,
    peak: -1.2,
  });
  assert.match(songNote, /In your DAW/);
  assert.match(songNote, /118 BPM/);
  assert.match(songNote, /A minor/);
  assert.match(songNote, /dawn\.wav/);
  assert.match(songNote, /lead\.mid/);
  assert.match(songNote, /Apache-2\.0/);
  assert.match(songNote, /synthetic content/);

  const notes = flStudioNotes({
    song: { title: 'Nocturne', clock: { tempo: [[0, 72]], meter: [4, 4], bars: 16 } },
    brief: { moodLabel: 'Calm', settings: { bpm: 72, key: 'C major' }, describe: 'Piano pulse' },
    parts: ['piano'],
  });
  assert.match(notes, /In your DAW/);
  assert.match(notes, /Playlist/);
  assert.match(notes, /Channel rack/);
  assert.match(notes, /72 BPM/);
  assert.match(notes, /C major/);
});

test('Help guide supports local and online clients without leaking internal film JSON filenames', async () => {
  const help = await readFile(new URL('../src/HelpPage.jsx', import.meta.url), 'utf8');
  for (const required of ['Updating Studio', 'id="help-best"', 'Say where a turn stops']) {
    assert.ok(help.includes(required), `HelpPage missing required marker: ${required}`);
  }
  const editSection = help.slice(help.indexOf('id="help-edit"'), help.indexOf('id="help-scene"'));
  assert.match(editSection, /ComfyUI/i);
  assert.match(editSection, /online/i);
  assert.match(editSection, /Plugins/i);
  assert.doesNotMatch(help, /flows-film-details\.json/);
  assert.doesNotMatch(help, /flows-board\.json/);
});
