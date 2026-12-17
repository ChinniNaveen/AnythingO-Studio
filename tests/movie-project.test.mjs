import test from 'node:test';
import assert from 'node:assert/strict';
import { validateMovie } from '../electron/movie-project.mjs';
import { decideClose } from '../src/save-state.mjs';

const clip = (id, kind = 'video') => ({ id, kind, path: `C:/shots/${id}.${kind === 'audio' ? 'wav' : kind === 'image' ? 'png' : 'mp4'}`,
  name: id, durationMs: kind === 'image' ? 0 : 5000, inMs: 1000, outMs: 4000, startMs: 500, volume: 0.5 });
test('unsafe IDs, duplicate IDs, invalid trims and unsupported media fail before copying', () => {
  for (const clips of [[clip('../escape')], [clip('same'), clip('same')], [{ ...clip('trim'), outMs: 6000 }],
    [{ ...clip('bad'), path: 'C:/run.exe' }], [{ ...clip('bad'), inMs: NaN }]]) {
    assert.throws(() => validateMovie({ version: 1, name: 'Movie', clips }));
  }
});
test('movie save-before-exit respects cancellation and saves successfully', async () => {
  let attempts = 0;
  const state = { askBeforeExit: true, movieState: { dirty: true, save: async () => { attempts++; return false; } } };
  assert.equal(await decideClose(state, async () => 'cancel'), false);
  assert.equal(attempts, 0);
  assert.equal(await decideClose(state, async (options) => { assert.equal(options.movie, true); return 'save'; }), false);
  assert.equal(attempts, 1);
  state.movieState.save = async () => true;
  assert.equal(await decideClose(state, async () => 'save'), true);
});
