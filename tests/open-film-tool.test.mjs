import test from 'node:test';
import { trackedMkdtempSync as mkdtempSync } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmFolder } from '../electron/agent-film.mjs';
import { TOOLS } from '../integrations/agent-plugin/server/tools.mjs';

test('open_film opens only a real film folder, given as a full path', async () => {
  const base = mkdtempSync(join(tmpdir(), 'open-film-'));
  const film = join(base, 'Blackout - Sky'); mkdirSync(film); writeFileSync(join(film, 'flows-board.json'), '{}');
  const empty = join(base, 'empty'); mkdirSync(empty);
  assert.equal(await filmFolder(film), film);
  await assert.rejects(filmFolder('Films/Blackout'), /full path/);
  await assert.rejects(filmFolder(join(base, 'missing')), /no folder/);
  await assert.rejects(filmFolder(empty), /not a Studio film/);
  assert.ok(TOOLS.some((t) => t.name === 'open_film' && t.inputSchema.required.includes('folder')));
});

test('a film opened by an agent becomes the board folder, so start_overnight finds it (night-run bug B9)', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../src/FilmBoard.jsx', import.meta.url), 'utf8');
  const line = source.split('\n').find((l) => l.includes("name === 'open-film'"));
  assert.match(line, /folderRef\.current = root; setFolder\(root\); await load\(root\)/);
});

test('set_shot can chain shots (continuesFrom) and find a shot by its id', () => {
  const tool = TOOLS.find((t) => t.name === 'set_shot');
  assert.ok(tool.inputSchema.properties.id, 'set_shot takes an id');
  assert.match(tool.inputSchema.properties.fields.description, /continuesFrom/);
  assert.ok(!(tool.inputSchema.required || []).includes('shot'), 'the number is not required when an id is given');
});
