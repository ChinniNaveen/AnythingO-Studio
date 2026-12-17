// Build order item 4 (Naveen, 19 Nov 2026), "Text has no shadow, spacing or fonts": the fonts and halo came in #299;
// this adds letter spacing, line spacing and a drop shadow to Editor text, in the export, the still frame and Play.
import test from 'node:test';
import assert from 'node:assert/strict';
import { edit, newCut } from '../src/cut-model.mjs';
import { exportArgs, frameArgs, wrapText } from '../electron/cut-render.mjs';

const make = (commands) => commands.reduce((cut, command) => edit(cut, command).cut, newCut({ width: 1080, height: 1920 }));
// Every letter is half its height wide, so the sums can be checked by hand.
const io = { fontFile: () => 'f.ttf', textFile: (t) => `[${t}]`, measure: (_f, t, px) => [...t].length * px * 0.5 };
const draws = (graph) => [...graph.matchAll(/drawtext=[^\[]*textfile=[^\]]*\[([^\]]*)\]([^,;]*)/g)].map((m) => ({ text: m[1], rest: m[2] }));
const title = (style, text = 'AB C') => make([{ command: 'addItem', lane: 'title', start: 0, length: 2, text, style: { size: 0.05, halo: 0, outline: 0, x: 0.5, y: 0.5, ...style } }]);

test('the style takes letter spacing, line spacing and a drop shadow, in range; other values are refused in words', () => {
  const cut = title({ letterSpacing: 0.1, lineSpacing: 1.8, shadow: 0.004, shadowColour: '#11223380' });
  const st = cut.lanes.find((l) => l.id === 'title').items[0].style;
  assert.deepEqual([st.letterSpacing, st.lineSpacing, st.shadow, st.shadowColour], [0.1, 1.8, 0.004, '#11223380']);
  assert.equal(title({ letterSpacing: -0.03 }).lanes.find((l) => l.id === 'title').items[0].style.letterSpacing, -0.03); // tight is allowed
  assert.throws(() => title({ letterSpacing: 0.9 }), /letterSpacing/);
  assert.throws(() => title({ lineSpacing: 0.2 }), /lineSpacing/);
  assert.throws(() => title({ shadowColour: 'black' }), /colour like/);
});

test('letter spacing draws each letter on its own, placed by the width before it plus the spacing, centred as a whole', () => {
  // 1920 high: size 96 px, half-width letters 48 px, spacing 0.25 × 96 = 24 px. "AB C" is 4 × 48 + 3 × 24 = 264 wide.
  const graph = exportArgs(title({ letterSpacing: 0.25 }), 'out.mp4', io).args.join(' ');
  const letters = draws(graph);
  assert.deepEqual(letters.map((d) => d.text), ['A', 'B', 'C']); // the space is not drawn
  const xs = letters.map((d) => Number(d.rest.match(/:x=([\d.]+)/)[1]));
  assert.deepEqual(xs, [540 - 132, 540 - 132 + 72, 540 - 132 + 216]);
  // Each letter sits on the line's baseline, not by its own top.
  assert.ok(letters.every((d) => /:y='[\d.]+-ascent'/.test(d.rest)), letters[0].rest);
  // Without spacing the line is one drawtext, centred by ffmpeg.
  const plain = draws(exportArgs(title({}), 'out.mp4', io).args.join(' '));
  assert.deepEqual(plain.map((d) => d.text), ['AB C']);
  assert.match(plain[0].rest, /:x=540-text_w\/2/);
});

test('wider letters wrap sooner, and a counting number keeps its plain spacing', () => {
  assert.ok(wrapText('one two three four five six seven', 96, 1080, 48).length > wrapText('one two three four five six seven', 96, 1080).length);
  const cut = make([{ command: 'addItem', lane: 'title', start: 0, length: 3, counter: { from: 1, to: 10 }, style: { letterSpacing: 0.3, halo: 0 } }]);
  assert.equal(draws(exportArgs(cut, 'out.mp4', io).args.join(' ')).length, 1);
});

test('line spacing sets the step from one line to the next; 1.3 when left out', () => {
  const ys = (style) => draws(exportArgs(title(style, 'one\ntwo'), 'out.mp4', io).args.join(' ')).map((d) => Number(d.rest.match(/:y=([\d.]+)/)[1]));
  const [a, b] = ys({}); assert.equal(Math.round(b - a), Math.round(96 * 1.3));
  const [c, d] = ys({ lineSpacing: 2 }); assert.equal(Math.round(d - c), 192);
});

test('a drop shadow is on the words only (not under the halo), offset down and right, in its colour', () => {
  const graph = exportArgs(title({ shadow: 0.005, shadowColour: '#000000A6', halo: 0.01, haloColour: '#00000080' }, 'Hi'), 'out.mp4', io).args.join(' ');
  const all = draws(graph);
  const shadowed = all.filter((d) => /shadowx/.test(d.rest));
  assert.equal(shadowed.length, 1);
  assert.match(shadowed[0].rest, /:shadowx=10:shadowy=10:shadowcolor=0x000000@0\.651/);
  assert.equal(all.length, 4); // three halo passes, then the words
  // Spaced letters each carry the shadow, and the still frame draws it too.
  const spaced = draws(exportArgs(title({ shadow: 0.005, letterSpacing: 0.1 }, 'Hi'), 'out.mp4', io).args.join(' '));
  assert.ok(spaced.length === 2 && spaced.every((d) => /shadowx=10/.test(d.rest)));
  const still = frameArgs(title({ shadow: 0.005 }, 'Hi'), 1, 'f.png', io).join(' ');
  assert.match(still, /shadowx=10/);
  assert.doesNotMatch(exportArgs(title({}, 'Hi'), 'out.mp4', io).args.join(' '), /shadowx/);
});

test('lit words land on the same spaced letters', () => {
  const cut = make([{ command: 'addItem', lane: 'caption', start: 0, length: 2, text: 'ab cd', style: { size: 0.05, halo: 0, x: 0.5, y: 0.5, colour: '#FFFFFF', letterSpacing: 0.25 } }]);
  const item = cut.lanes.find((l) => l.id === 'caption').items[0];
  const lit = edit(cut, { command: 'setHighlight', id: item.id, colour: '#FFD400' }).cut;
  const all = draws(exportArgs(lit, 'out.mp4', io).args.join(' '));
  const xOf = (d) => Number(d.rest.match(/:x=([\d.]+)/)[1]);
  const base = Object.fromEntries(all.slice(0, 4).map((d) => [d.text, xOf(d)]));
  assert.deepEqual(Object.keys(base), ['a', 'b', 'c', 'd']);
  const yellow = all.filter((d) => /FFD400/i.test(d.rest));
  // Only the lit word's own letters are drawn again (not the whole line up to it): "ab", then "cd".
  assert.deepEqual([...new Set(yellow.map((d) => d.text))], ['a', 'b', 'c', 'd']);
  assert.equal(yellow.length, all.length / 2); // the plain letters and the lit ones, each with the same passes
  for (const d of all) assert.equal(xOf(d), base[d.text], d.text);
});

test('a single line stays put when the line spacing changes; the box stays round the words', () => {
  const at = (style) => { const g = exportArgs(title({ ...style, box: true, boxColour: '#00000099' }, 'Hi'), 'out.mp4', io).args.join(' '); return [Number(g.match(/drawtext=[^,;]*?:y=([\d.]+)/)[1]), g.match(/overlay=x=\d+:y=(\d+)/)[1], g.match(/color=c=black:s=(\d+x\d+)/)[1]]; };
  assert.deepEqual(at({ lineSpacing: 3 }), at({}));
  assert.deepEqual(at({ lineSpacing: 0.8 }), at({}));
});

test('an outline is drawn under every spaced letter first, so no outline covers the letter before it', () => {
  const all = draws(exportArgs(title({ letterSpacing: -0.03, outline: 0.004, outlineColour: '#000000' }, 'AB'), 'out.mp4', io).args.join(' '));
  assert.deepEqual(all.map((d) => [d.text, /borderw/.test(d.rest)]), [['A', true], ['B', true], ['A', false], ['B', false]]);
});

test('an accent, an emoji or a Telugu letter with its vowel sign is one letter, not torn apart', () => {
  const letters = draws(exportArgs(title({ letterSpacing: 0.2 }, 'é👍🏽కి'), 'out.mp4', io).args.join(' ')).map((d) => d.text);
  assert.deepEqual(letters, ['é', '👍🏽', 'కి']);
});

test('the still frame spaces the letters too, and a popping title scales each letter\'s place from the centre', () => {
  const still = draws(frameArgs(title({ letterSpacing: 0.25 }), 1, 'f.png', io).join(' '));
  assert.deepEqual(still.map((d) => d.text), ['A', 'B', 'C']);
  const pop = make([{ command: 'addItem', lane: 'title', start: 0, length: 2, text: 'AB', textIn: { kind: 'pop', length: 0.5 }, style: { size: 0.05, halo: 0, outline: 0, x: 0.5, y: 0.5, letterSpacing: 0.25 } }]);
  // 2 × 48 + 24 = 120 wide: A starts 60 left of the centre, B 12 right of it, both times the pop's scale.
  const xs = [...exportArgs(pop, 'out.mp4', io).args.join(' ').matchAll(/:x='540\+\((-?\d+)\)\*\(0\.5/g)].map((m) => Number(m[1]));
  assert.deepEqual(xs, [-60, 12]);
  assert.throws(() => title({ shadow: 0.2 }), /shadow/);
});
