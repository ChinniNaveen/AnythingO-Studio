import test from 'node:test';
import assert from 'node:assert/strict';
import { SEATS, mixPass, partFamily } from '../src/mix-pass.mjs';
import { notesBrief } from '../src/music-notes.mjs';

test('each part is known by its name, then its role, then its General MIDI program', () => {
  assert.equal(partFamily({ id: 'bansuri' }), 'lead');
  assert.equal(partFamily({ id: 'basses' }), 'bass');
  assert.equal(partFamily({ id: 'bassoon_line' }), 'lead');
  assert.equal(partFamily({ id: 'cellos' }), 'cellos');
  assert.equal(partFamily({ id: 'choir_aah' }), 'choir');
  assert.equal(partFamily({ id: 'tabla_groove' }), 'drums');
  assert.equal(partFamily({ id: 'a', role: 'bass' }), 'bass');
  assert.equal(partFamily({ id: 'b', program: 46 }), 'harp');
  assert.equal(partFamily({ id: 'c', program: 60 }), 'horns');
  assert.equal(partFamily({ id: 'd', bank: 128, program: 0 }), 'drums');
  assert.equal(partFamily({ id: 'e', role: 'texture' }), 'pad');
  assert.equal(partFamily({ id: 'f' }), 'other');
});

test('the mix pass seats and cleans every part, keeps the writer\'s choices and notes, and sets the -14 LUFS glue master', () => {
  const song = { schema: 'music-production/v1', mix: { target_lufs: -12, dynamics: 'wide' }, tracks: [
    { id: 'violins', engine: 'soundfont', program: 48, notes: [{ id: 'n1', on: 0, duration: 1, pitch: 74 }], mix: { pan: -0.4, space: 'church' } },
    { id: 'basses', engine: 'soundfont', program: 43, mix: { highpass: 40 } },
    { id: 'horn', engine: 'soundfont', program: 60 },
    { id: 'synth_lead', engine: 'surge', surge: { preset: 'x' } },
  ] };
  const { song: mixed, seats } = mixPass(song);
  assert.deepEqual(seats.map((s) => s.family), ['violins', 'bass', 'horns', 'lead']);
  const [vln, bass, horn, synth] = mixed.tracks;
  assert.equal(vln.mix.pan, -0.4, 'pan kept');
  assert.equal(vln.mix.depth_m, SEATS.violins.depth_m);
  assert.equal(vln.mix.space, undefined, 'one shared reverb');
  assert.deepEqual(vln.notes, song.tracks[0].notes, 'notes untouched');
  assert.equal(bass.mix.highpass, 40, 'the writer\'s high-pass kept');
  assert.equal(bass.mix.saturate, 0.2);
  assert.equal(horn.mix.facing, 'back');
  assert.equal(synth.mix.depth_m, undefined, 'a synth is cleaned, not seated');
  assert.equal(synth.mix.highpass, SEATS.lead.highpass);
  assert.deepEqual(mixed.mix, { target_lufs: -14, dynamics: 'wide', chain: 'bus', rules: 2, mono_below_hz: 120, c80_db: 6 });
  assert.equal(song.tracks[0].mix.space, 'church', 'the song passed in is not changed');
});

test('the mix pass is on by default and can be switched off', () => {
  assert.equal(notesBrief({ mood: 'sad', describe: 'x' }).mix, true);
  assert.equal(notesBrief({ mood: 'sad', describe: 'x', mix: false }).mix, false);
});
