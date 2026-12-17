// #224: every folder Studio writes outside a film is named once. The list, the code and the docs page must agree.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

import { fileURLToPath } from 'node:url';
import { readAllMainSources } from './helpers/temp-dir.mjs';

const require = createRequire(import.meta.url);
const { SETTINGS, DOCUMENTS, MUSIC, SETTINGS_PLACE, studioFolders } = require('../electron/studio-folders.cjs');
const main = readAllMainSources(fileURLToPath(new URL('..', import.meta.url)));
const page = readFileSync(new URL('../docs/folders.md', import.meta.url), 'utf8');

test('no existing file moves: every path is the one Studio used in 0.6.191', () => {
  const f = studioFolders({ settings: join('S'), documents: join('D') });
  const old = {
    updateSource: 'update-source.json', upgrades: 'upgrades', sourceUpdate: 'source-update.json', youtubeQueue: 'youtube-queue.json',
    recentFiles: 'recent-files.json', toolPaths: 'tool-paths.json', localWriter: 'local-writer.json', mediaLengths: 'media-lengths.json',
    soundFolder: 'sound-folder.json', overnightFilm: 'overnight-film.json', cutRoots: 'cut-roots.json', chats: 'chats', chatMcp: 'chat-mcp.json',
    filmTools: 'film-tools',
  };
  for (const [key, name] of Object.entries(old)) assert.equal(f.in(key), join('S', name), key);
  assert.equal(f.in('musicSkill'), join('S', 'tools', 'music-skill'));
  assert.equal(f.in('filmTools', 'a.json'), join('S', 'film-tools', 'a.json'));
  assert.equal(f.documents('films'), join('D', 'AnythingO Studio Films'));
  assert.equal(f.documents('projects'), join('D', 'AnythingO Studio Projects'));
  assert.equal(f.documents('flows'), join('D', 'AnythingO Studio Flows'));
  assert.equal(f.documents('cuts'), join('D', 'AnythingO Studio Cuts'));
  assert.equal(studioFolders({ settings: 'S', music: () => 'M' }).music('sound'), join('M', 'AnythingO Studio'));
  assert.equal(f.in('logs'), join('S', 'logs'));
});

test('a settings path never needs the Documents or Music folder, which some computers cannot find', () => {
  const f = studioFolders({ settings: 'S', documents: () => { throw new Error('no Documents'); }, music: () => '' });
  assert.equal(f.in('recentFiles'), join('S', 'recent-files.json'));
  assert.throws(() => f.documents('films'), /no Documents/);
  assert.throws(() => f.music('sound'), /Music folder could not be found/);
});

test('the files other parts of Studio name themselves are on the list with the same names', () => {
  const read = (file) => readFileSync(new URL(`../electron/${file}`, import.meta.url), 'utf8');
  const names = new Set(SETTINGS.map((s) => s.name));
  const expect = {
    'plugins.cjs': ['plugins.json', 'plugins.lock'], 'chatgpt-account.cjs': ['chatgpt-account.bin', 'chatgpt-host.json'],
    'flows-account.cjs': ['flows-account.bin'], 'google-account.cjs': ['google-account.bin', 'youtube-account.bin'],
    'plugin-catalog.cjs': ['plugin-catalog.json', 'plugin-catalog.sig', 'plugin-versions.bin'], 'studio.cjs': ['studio.json'],
    'agent-bridge.cjs': ['agent-bridge-settings.json', 'agent-bridge.json'], 'project-brain-store.mjs': ['brain'],
  };
  for (const [file, list] of Object.entries(expect)) for (const name of list) {
    assert.ok(read(file).includes(`'${name}'`), `${file} still writes ${name}`);
    assert.ok(names.has(name), `${name} (from ${file}) is on the list`);
  }
});

test('a name that is not on the list is refused, with what to do', () => {
  const f = studioFolders({ settings: 'S', documents: 'D' });
  assert.throws(() => f.in('nope'), /studio-folders\.cjs and docs\/folders\.md/);
  assert.throws(() => f.documents('nope'), /no folder named/);
});

test('main.cjs has no loose settings, Documents or Music path: each comes from the list', () => {
  // Any path.join that starts from one of Electron's own folders, or from the profile folder, must go through the list.
  const loose = main.split('\n').map((line, i) => ({ line, n: i + 1 }))
    .filter(({ line }) => /path\.join\(\s*(app\.getPath\('(userData|documents|music)'\)|studioProfile\.folder)\s*,/.test(line));
  assert.deepEqual(loose.map(({ n, line }) => `${n}: ${line.trim().slice(0, 90)}`), [], 'use studioPaths().in(key), .documents(key) or .music(key), and add the name to electron/studio-folders.cjs and docs/folders.md');
  // The folders themselves may only be read where the list is set up and where a module is handed its folder.
  const reads = (name) => (main.match(new RegExp(`getPath\\('${name}'\\)`, 'g')) || []).length;
  assert.equal(reads('music'), 1, "app.getPath('music') is read once, for the list");
  assert.equal(reads('documents'), 3, "app.getPath('documents') is read for the list, for finding tools, and as the chat's working folder");
  for (const [, key] of main.matchAll(/(?:studioPaths\(\)|studioFolders\([^)]*\))\.in\('([^']+)'/g)) assert.ok(SETTINGS.some((s) => s.key === key), `${key} is on the list`);
  for (const [, key] of main.matchAll(/studioPaths\(\)\.documents\('([^']+)'/g)) assert.ok(DOCUMENTS.some((d) => d.key === key), `${key} is on the list`);
  for (const [, key] of main.matchAll(/studioPaths\(\)\.music\('([^']+)'/g)) assert.ok(MUSIC.some((d) => d.key === key), `${key} is on the list`);
});

test('keys are unique and every entry says what it holds and whether to keep it', () => {
  assert.equal(new Set(SETTINGS.map((s) => s.key)).size, SETTINGS.length);
  assert.equal(new Set(SETTINGS.map((s) => s.name)).size, SETTINGS.length);
  for (const s of SETTINGS) { assert.ok(s.what.length > 10 && s.group, s.key); assert.ok(['yes', 'no'].includes(s.keep), s.key); }
  for (const s of SETTINGS.filter((x) => /\.bin$|plugins\.json$/.test(x.name))) assert.equal(s.keep, 'yes', `${s.name} holds keys or a sign-in`);
});

test('docs/folders.md and the list agree, both ways', () => {
  for (const s of SETTINGS) assert.ok(page.includes(`| \`${s.name.replace(/\\/g, '/')}${s.dir ? '/' : ''}\` | ${s.what} | ${s.keep} | \`${s.key}\` |`), `docs/folders.md has the row for ${s.key}`);
  for (const d of [...DOCUMENTS, ...MUSIC]) assert.ok(page.includes(`| \`${d.name}/\` | ${d.what} | \`${d.key}\` |`), `docs/folders.md has the row for ${d.key}`);
  for (const place of Object.values(SETTINGS_PLACE)) assert.ok(page.includes(place), place);
  const keys = [...page.matchAll(/\| `([a-zA-Z]+)` \|\r?\n/g)].map((m) => m[1]);
  const known = new Set([...SETTINGS, ...DOCUMENTS, ...MUSIC].map((x) => x.key));
  assert.ok(keys.length >= SETTINGS.length + DOCUMENTS.length + MUSIC.length);
  for (const key of keys) assert.ok(known.has(key), `docs/folders.md names ${key}, which is not on the list`);
});
