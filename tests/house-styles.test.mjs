// #299 part 1: the house text styles and the fonts that come with Studio (Naveen, 19 Nov: "bring multiple texts which
// are good to use in youtube and great for stories and shots like us").
import test from 'node:test';
import { trackedMkdtempSync as mkdtempSync } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { edit, newCut, HOUSE_GROUPS, HOUSE_STYLES, STUDIO_FONTS } from '../src/cut-model.mjs';
import { exportArgs, fontFinder, fontFolders, haloPasses, studioFontFolder } from '../electron/cut-render.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const make = (commands) => commands.reduce((cut, command) => edit(cut, command).cut, newCut({ width: 1080, height: 1920 }));
const items = (cut, lane) => cut.lanes.find((l) => l.id === lane).items;

test('every font that comes with Studio is found by name in src/fonts, with its licence next to it', async () => {
  assert.equal(path.resolve(studioFontFolder()), path.join(root, 'src', 'fonts'));
  assert.equal(path.resolve(fontFolders()[0]), path.join(root, 'src', 'fonts')); // looked in first, before the PC's own fonts
  const find = await fontFinder([studioFontFolder()]);
  for (const name of STUDIO_FONTS) {
    const file = find(name);
    assert.equal(path.dirname(path.resolve(file)), path.join(root, 'src', 'fonts'), `${name} was not found in src/fonts`);
    const family = path.basename(file).split(/[-.]/)[0];
    assert.ok(existsSync(path.join(root, 'src', 'fonts', `${family}-OFL.txt`)) || existsSync(path.join(root, 'src', 'fonts', `${family}-LICENSE.txt`)), `${name} has no licence file`);
  }
  assert.equal(new Set(STUDIO_FONTS.map(find)).size, STUDIO_FONTS.length); // no two names land on the same file
  assert.ok(STUDIO_FONTS.length >= 15);
});

test('Play loads every Studio font with @font-face, and the packaged app ships fonts once without duplicating src/fonts', async () => {
  const css = readFileSync(path.join(root, 'src', 'cut-editor.css'), 'utf8');
  for (const name of STUDIO_FONTS) {
    const rule = new RegExp(`@font-face \\{ font-family: '${name}'; src: url\\('\\./fonts/([^']+)'\\)`).exec(css);
    assert.ok(rule, `no @font-face for ${name}`);
    assert.ok(existsSync(path.join(root, 'src', 'fonts', rule[1])), `${rule[1]} is missing`);
  }
  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(pkg.build.files.includes('dist/**'));
  assert.ok(!pkg.build.files.includes('src/fonts/**'), 'src/fonts should not be duplicated alongside dist/assets');
  // Verify fontFinder resolves Vite-hashed filenames in dist/assets cleanly too.
  const { mkdtempSync, copyFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(path.join(tmpdir(), 'studio-dist-fonts-'));
  try {
    const findSrc = await fontFinder([studioFontFolder()]);
    for (const name of STUDIO_FONTS) {
      const f = findSrc(name);
      const ext = path.extname(f);
      copyFileSync(f, path.join(dir, `${path.basename(f, ext)}-AbCd1234${ext}`));
    }
    const findDist = await fontFinder([dir]);
    for (const name of STUDIO_FONTS) {
      assert.equal(path.dirname(path.resolve(findDist(name))), path.resolve(dir), `${name} resolved from Vite-hashed dist/assets`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('every house style is valid, uses a Studio font, sits under one heading and stays out of the Shorts buttons', () => {
  assert.ok(Object.keys(HOUSE_STYLES).length >= 15);
  for (const [id, house] of Object.entries(HOUSE_STYLES)) {
    assert.ok(STUDIO_FONTS.includes(house.style.font), `${id}: ${house.style.font}`);
    assert.ok(HOUSE_GROUPS.includes(house.group), `${id}: ${house.group}`);
    assert.ok(house.name && house.words, id);
    assert.ok(house.style.y <= 0.75, `${id} sits in the bottom quarter, under the Shorts buttons`);
    const cut = make([{ command: 'addItem', lane: 'title', start: 0, length: 2, text: 'Hello', style: { house: id } }]);
    const item = items(cut, 'title')[0];
    assert.equal(item.style.house, id);
    for (const [key, value] of Object.entries(house.style)) assert.deepEqual(item.style[key], value, `${id}.${key}`);
  }
  for (const group of HOUSE_GROUPS) assert.ok(Object.values(HOUSE_STYLES).some((h) => h.group === group), `${group} is empty`);
});

test('a house style is given first and the parts named with it change it; an unknown one is refused in words', () => {
  const cut = make([{ command: 'addItem', lane: 'caption', start: 0, length: 2, text: 'Big news', style: { house: 'poster', colour: '#FFFFFF', y: 0.5 } }]);
  const { style } = items(cut, 'caption')[0];
  assert.deepEqual([style.font, style.colour, style.y, style.outline], ['Anton', '#FFFFFF', 0.5, 0.004]);
  assert.throws(() => make([{ command: 'addItem', lane: 'caption', start: 0, length: 2, text: 'x', style: { house: 'neon' } }]), /house style|enum|must be equal/);
  // The next caption on the lane looks the same, so a run of captions keeps one style.
  const two = edit(cut, { command: 'addItem', lane: 'caption', start: 2, length: 2, text: 'More' }).cut;
  assert.equal(items(two, 'caption')[1].style.font, 'Anton');
});

test('a soft halo is three wider-to-narrower see-through outlines; none when it is 0 or under a pixel', () => {
  assert.deepEqual(haloPasses({ halo: 0 }, 1920), []);
  assert.deepEqual(haloPasses({ halo: 0.0002 }, 1920), []);
  const passes = haloPasses({ halo: 0.012, haloColour: '#000000B3' }, 1920);
  assert.deepEqual(passes.map((p) => p.width), [23, 15, 8]);
  assert.deepEqual(passes.map((p) => p.colour), ['#0000002D', '#0000003F', '#00000062']);
});

test('the export draws a house style with its own font file and the halo under the words', () => {
  const cut = make([{ command: 'addItem', lane: 'title', start: 0, length: 2, text: 'The end', style: { house: 'film' } }]);
  const files = [];
  const graph = exportArgs(cut, 'out.mp4', { fontFile: (name) => { files.push(name); return `${name}.ttf`; }, textFile: () => 'text.txt' }).args.join(' ');
  assert.ok(files.includes('Cinzel'));
  const draws = graph.match(/drawtext=[^,;]*(?:,[^;]*?)?/g) || [];
  assert.ok(draws.length >= 4, 'three halo passes and the words');
  assert.match(graph, /borderw=23/);
});

test('on a wrapped caption every line\'s halo is drawn before any of the words, so it never covers the line above', () => {
  const cut = make([{ command: 'addItem', lane: 'caption', start: 0, length: 2, text: 'the first line\nthe second line', style: { house: 'caption' } }]);
  const io = { fontFile: () => 'f.ttf', textFile: (t) => `[${t}]`, measure: (_f, t, px) => t.length * px * 0.5 };
  const graph = exportArgs(cut, 'out.mp4', io).args.join(' ');
  const draws = [...graph.matchAll(/drawtext=[^\[]*textfile=[^\]]*\[([^\]]*)\][^,\[]*?fontcolor=([^:]+)/g)].map((m) => ({ words: m[1], colour: m[2] }));
  const words = draws.map((d, i) => (/F5F3EE/i.test(d.colour) ? i : -1)).filter((i) => i >= 0);
  const halos = draws.map((d, i) => (/^0x000000@/i.test(d.colour) || /000000[0-9A-F]{2}$/i.test(d.colour) ? i : -1)).filter((i) => i >= 0);
  assert.equal(words.length, 2); assert.equal(halos.length, 6);
  assert.ok(Math.max(...halos) < Math.min(...words), JSON.stringify(draws));
});

test('a new caption put before every other one takes the look of the caption right after it, not the plain default', () => {
  let cut = make([{ command: 'addItem', lane: 'caption', start: 4, length: 2, text: 'First made', style: { house: 'pill' } }]);
  cut = edit(cut, { command: 'addItem', lane: 'caption', start: 8, length: 2, text: 'Newest', style: { house: 'comic' } }).cut;
  cut = edit(cut, { command: 'addItem', lane: 'caption', start: 0, length: 2, text: 'Goes first' }).cut;
  const first = items(cut, 'caption').find((i) => i.text === 'Goes first');
  assert.equal(first.style.font, 'Poppins SemiBold'); // the pill at 4 s, the one right after it
});
