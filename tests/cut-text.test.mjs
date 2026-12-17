// #244: counters and timers, text coming in and going out, a lane's style for new captions, and outlines that show.
import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { counterExpansion, cutSummary, edit, highlightAt, highlightWindows, newCut, STYLE_DEFAULTS, textAt, textMotionAt, textMotionExpr, undo } from '../src/cut-model.mjs';
import { exportArgs, frameArgs, outlinePixels } from '../electron/cut-render.mjs';

const make = (commands) => commands.reduce((cut, command) => edit(cut, command).cut, newCut());
const items = (cut, lane) => cut.lanes.find((l) => l.id === lane).items;
const title = (extra) => ({ command: 'addItem', lane: 'title', start: 0, length: 10, ...extra });

test('a counter counts down in whole seconds, tenths or minutes and seconds, and up from 0', () => {
  const cut = make([title({ counter: { from: 10, to: 0 } }), title({ start: 10, length: 2, text: 'T-{n}', counter: { from: 2, to: 0, format: 'tenths' } }), title({ start: 12, length: 90, counter: { from: 0, to: 90, format: 'mmss' } })]);
  const [down, tenths, clock] = items(cut, 'title');
  assert.equal(down.text, '{n}'); // no words: the number alone
  assert.deepEqual([0, 0.5, 1, 1.01, 9.9].map((t) => textAt(down, t)), ['10', '10', '9', '9', '1']);
  assert.deepEqual([10, 10.05, 11, 11.95].map((t) => textAt(tenths, t)), ['T-2.0', 'T-2.0', 'T-1.0', 'T-0.1']);
  assert.deepEqual([12, 12.5, 72, 101.9].map((t) => textAt(clock, t)), ['00:00', '00:00', '01:00', '01:29']);
  assert.deepEqual(cutSummary(cut).lanes.find((l) => l.lane === 'title').items[0].counter, { from: 10, to: 0, format: 'seconds' });
  // For ffmpeg: the same sum, and words around it are kept as they are (a % or \ shows as itself).
  assert.equal(counterExpansion({ ...tenths, text: '{n} 100% \\' }, '{n} 100% \\'), '%{eif:floor(ceil((20+-20*clip((t-10)/2,0,1))-0.000001)/10):d}.%{eif:mod(ceil((20+-20*clip((t-10)/2,0,1))-0.000001),10):d} 100\\% \\\\');
});

test('counters are checked, can be changed or turned off, and carry on across a split', () => {
  assert.throws(() => make([title({ counter: { from: 5, to: 5 } })]), /from and to to differ/);
  assert.throws(() => make([title({ counter: { from: 5, to: 0, format: 'hours' } })]), /seconds, tenths or mmss/);
  assert.throws(() => make([title({ counter: { from: -1, to: 0 } })]), /at least 0/);
  let cut = make([title({ counter: { from: 10, to: 0 } })]);
  const id = items(cut, 'title')[0].id;
  cut = edit(cut, { command: 'setCounter', id, format: 'mmss' }).cut;
  assert.deepEqual(items(cut, 'title')[0].counter, { from: 10, to: 0, format: 'mmss' });
  cut = edit(cut, { command: 'setCounter', id, off: true }).cut;
  assert.equal(items(cut, 'title')[0].counter, undefined);
  cut = undo(cut).cut;
  assert.deepEqual(items(cut, 'title')[0].counter, { from: 10, to: 0, format: 'mmss' });
  cut = edit(cut, { command: 'split', id, at: 4 }).cut;
  const [first, second] = items(cut, 'title');
  assert.deepEqual([first.counter.from, first.counter.to, second.counter.from, second.counter.to], [10, 6, 6, 0]);
  assert.equal(textAt(first, 3.5), textAt({ ...items(undo(cut).cut, 'title')[0] }, 3.5)); // reads the same as before the split
  assert.deepEqual(items(undo(cut).cut, 'title')[0].counter, { from: 10, to: 0, format: 'mmss' });
});

test('titles fade or pop in and out over a length, checked against the item\'s length', () => {
  let cut = make([title({ length: 3, text: 'Hi', textIn: { kind: 'pop' }, textOut: { kind: 'fade', length: 1 } })]);
  const item = items(cut, 'title')[0];
  assert.deepEqual([item.textIn, item.textOut], [{ kind: 'pop', length: 0.3 }, { kind: 'fade', length: 1 }]);
  const at = (t) => { const m = textMotionAt(item, t); return [Math.round(m.alpha * 100) / 100, Math.round(m.scale * 100) / 100]; };
  assert.deepEqual(at(0), [0, 0.5]); // starts small and clear
  assert.ok(at(0.2)[1] > 1, 'it springs past full size');
  assert.deepEqual(at(1.5), [1, 1]);
  assert.deepEqual(at(2.5), [0.5, 1]); // half way through the fade out
  assert.deepEqual(at(3), [0, 1]);
  const expr = textMotionExpr(item);
  assert.match(expr.alpha, /min\(1,clip\(\(t-0\)\/0\.3,0,1\)\*2\.5\)\*clip\(\(3-t\)\/1,0,1\)/);
  assert.match(expr.scale, /^\(0\.5\+0\.5\*/);
  assert.deepEqual(textMotionExpr({ start: 0, length: 3, text: 'x' }), { alpha: null, scale: null });
  assert.throws(() => make([title({ length: 1, text: 'x', textIn: { kind: 'fade', length: 0.8 }, textOut: { kind: 'fade', length: 0.8 } })]), /at most 1 s together/);
  assert.throws(() => edit(cut, { command: 'trim', id: item.id, length: 1 }), /at most 1 s together/);
  assert.throws(() => make([title({ text: 'x', transitionIn: { kind: 'fade' } })]), /textIn/);
  cut = edit(cut, { command: 'setTextMotion', id: item.id, textIn: { kind: 'none' } }).cut;
  assert.equal(items(cut, 'title')[0].textIn, undefined);
  assert.deepEqual(items(undo(cut).cut, 'title')[0].textIn, { kind: 'pop', length: 0.3 });
  // A split: the first part comes in, the second goes out.
  const parts = items(edit(cut, { command: 'split', id: item.id, at: 1 }).cut, 'title');
  assert.deepEqual([parts[0].textOut, parts[1].textIn, parts[1].textOut], [undefined, undefined, { kind: 'fade', length: 1 }]);
});

test('a new caption takes the lane\'s style, or else the look of the caption before it, and setLaneStyle can restyle the lane', () => {
  const caption = (start, extra = {}) => ({ command: 'addItem', lane: 'caption', start, length: 2, text: `Line ${start}`, ...extra });
  let cut = make([caption(0, { style: { font: 'Impact', colour: '#FFEE00' } }), caption(2)]);
  assert.deepEqual([items(cut, 'caption')[1].style.font, items(cut, 'caption')[1].style.colour], ['Impact', '#FFEE00']); // same as the one before
  cut = edit(cut, { command: 'setLaneStyle', lane: 'caption', style: { font: 'Georgia', size: 0.05 } }).cut;
  cut = edit(cut, caption(4)).cut;
  assert.deepEqual([items(cut, 'caption')[2].style.font, items(cut, 'caption')[2].style.size, items(cut, 'caption')[2].style.colour], ['Georgia', 0.05, STYLE_DEFAULTS.caption.colour]);
  assert.deepEqual(cutSummary(cut).lanes.find((l) => l.lane === 'caption').style, { font: 'Georgia', size: 0.05 });
  const before = cut;
  cut = edit(cut, { command: 'setLaneStyle', lane: 'caption', style: { colour: '#00FFFF' }, apply: true }).cut;
  assert.ok(items(cut, 'caption').every((item) => item.style.font === 'Georgia' && item.style.colour === '#00FFFF'));
  assert.deepEqual(undo(cut).cut.lanes, before.lanes); // one undo puts every caption and the lane back
  cut = edit(cut, { command: 'setLaneStyle', lane: 'caption', clear: true }).cut;
  assert.equal(cut.lanes.find((l) => l.id === 'caption').style, undefined);
  assert.throws(() => edit(cut, { command: 'setLaneStyle', lane: 'video', style: { font: 'Arial' } }), /must be equal|enum|title and caption/);
  assert.throws(() => edit(newCut(), { command: 'setLaneStyle', lane: 'caption', apply: true }), /no style to apply/);
});

test('an outline too thin to see is drawn at least 2 px (or 1/400 of the frame), and only the export reads t', () => {
  assert.equal(outlinePixels(0, 1080), 0);
  assert.equal(outlinePixels(0.002, 1080), 3); // 2.16 px would vanish; 1080 / 400 = 2.7
  assert.equal(outlinePixels(0.003, 1920), 6);
  assert.equal(outlinePixels(0.0005, 360), 2);
  assert.equal(outlinePixels(0.01, 1080), 11);
  const cut = make([title({ length: 3, text: 'Go {n}', counter: { from: 3, to: 0 }, textIn: { kind: 'pop', length: 0.5 }, style: { outline: 0.002 } })]);
  const files = [];
  const io = { fontFile: () => 'font.ttf', textFile: (text) => { files.push(text); return `text-${files.length}.txt`; } };
  const exported = exportArgs(cut, 'out.mp4', io).args.join(' ');
  assert.match(exported, /expansion=normal:fontsize='max\(1,round\(65\*\(0\.5\+0\.5\*/);
  assert.match(exported, /borderw=3:/);
  assert.match(files.at(-1), /^Go %\{eif:ceil/);
  const frame = frameArgs(cut, 0.25, 'f.png', io).join(' ');
  assert.match(frame, /expansion=none:fontsize='max\(1,round\(65\*[\d.]+\)\)'/); // the number worked out here, not t
  assert.doesNotMatch(frame, /\bt\b-|between\(t/);
  assert.equal(files.at(-1), 'Go 3');
});

test('a counter with no words of its own never shows "{n}": turned off it keeps its first number, and a split keeps the count', () => {
  let cut = make([title({ counter: { from: 10, to: 0 } })]);
  const id = items(cut, 'title')[0].id;
  const off = edit(cut, { command: 'setCounter', id, off: true }).cut;
  assert.deepEqual([items(off, 'title')[0].text, items(off, 'title')[0].counter], ['10', undefined]);
  assert.deepEqual(items(undo(off).cut, 'title')[0], items(cut, 'title')[0]);
  cut = edit(cut, { command: 'split', id, at: 0.01 }).cut;
  assert.ok(items(cut, 'title').every((item) => item.counter && textAt(item, item.start) !== '{n}'));
});

// #244 part 2.
test('the word being said is lit one after another, from its times or spread evenly, kept across a split and undone exactly', () => {
  const caption = { command: 'addItem', lane: 'caption', start: 2, length: 4, text: 'one two\nthree four' };
  let cut = make([{ ...caption, highlight: { colour: '#ffd400' } }]);
  let item = items(cut, 'caption')[0];
  assert.equal(item.highlight.colour, '#FFD400');
  assert.deepEqual(highlightWindows(item), [{ from: 2, to: 3 }, { from: 3, to: 4 }, { from: 4, to: 5 }, { from: 5, to: 6 }]);
  assert.deepEqual([1.9, 2, 3.5, 5.99, 6].map((t) => highlightAt(item, t)), [-1, 0, 1, 3, -1]);
  cut = edit(cut, { command: 'setHighlight', id: item.id, times: [0, 0.2, 0.5, 3] }).cut;
  item = items(cut, 'caption')[0];
  assert.deepEqual(highlightWindows(item).map((w) => w.to), [2.2, 2.5, 5, 6]);
  assert.deepEqual(items(undo(cut).cut, 'caption')[0].highlight, { colour: '#FFD400' }); // no times again, not the new ones
  assert.throws(() => edit(cut, { command: 'setHighlight', id: item.id, times: [0, 1] }), /one start time for each of the 4 words/);
  assert.throws(() => edit(cut, { command: 'setHighlight', id: item.id, times: [0, 2, 1, 3] }), /must go up/);
  assert.throws(() => edit(cut, { command: 'setHighlight', id: item.id, times: [0, 1, 2, 9] }), /at most 4/);
  assert.throws(() => edit(cut, { command: 'setCounter', id: item.id, from: 3, to: 0 }), /Turn the highlight off first/);
  assert.throws(() => make([{ ...caption, counter: { from: 3, to: 0 }, highlight: { colour: '#FFFFFF' } }]), /no words to highlight/);
  // New words: the times no longer fit, so the words are spread evenly again; undo brings both back.
  const reworded = edit(cut, { command: 'setText', id: item.id, text: 'just two' }).cut;
  assert.deepEqual(items(reworded, 'caption')[0].highlight, { colour: '#FFD400' });
  assert.deepEqual(items(undo(reworded).cut, 'caption')[0], item);
  // A split: each part lights the same word at the same time as before.
  const parts = items(edit(cut, { command: 'split', id: item.id, at: 3 }).cut, 'caption');
  for (const t of [2.1, 2.3, 2.9, 3.1, 5.5]) assert.equal(highlightAt(parts.find((p) => t >= p.start && t < p.start + p.length), t), highlightAt(item, t), `at ${t} s`);
  assert.deepEqual(items(undo(edit(cut, { command: 'split', id: item.id, at: 3 }).cut).cut, 'caption')[0], item);
  assert.deepEqual(items(edit(cut, { command: 'setHighlight', id: item.id, off: true }).cut, 'caption')[0].highlight, undefined);
});

test('a box is one rounded, padded rectangle round the block, and a lit word is drawn again in place over its line', () => {
  const cut = make([{ command: 'addItem', lane: 'caption', start: 0, length: 2, text: 'one two', style: { boxPadding: 0.5, boxRadius: 0.25 }, highlight: { colour: '#FFD400' } }]);
  const files = [];
  const io = { fontFile: () => 'font.ttf', textFile: (text) => { files.push(text); return `text-${files.length}.txt`; }, measure: (_font, text, px) => text.length * px * 0.5 };
  const graph = exportArgs(cut, 'out.mp4', io).args.join(' ');
  // 43 px text (0.04 of 1080): "one two" measures 150.5, padding 22, corners 11.
  assert.match(graph, /color=c=black:s=196x88:r=30,trim=end_frame=1,format=rgba,geq=r=0:g=0:b=0:a='153\*clip\(11\+0\.5-hypot/);
  assert.match(graph, /loop=loop=-1:size=1,trim=duration=2,setpts=PTS-STARTPTS\+0\/TB\[tx0b\]/);
  assert.doesNotMatch(graph, /:box=1/); // drawtext's own box hugged each line
  assert.deepEqual(files, ['one two', 'one', 'one two', 'one']); // the line; word 1 lit; word 2 lit over the line up to it
  assert.match(graph, /fontcolor=0xFFD400.*enable='gte\(t,-0\.001\)\*lt\(t,0\.999\)'/);
  assert.match(graph, /:y='[\d.]+-ascent'/);
  files.length = 0;
  frameArgs(cut, 1.5, 'f.png', io); // the second word: only its own two strings, with no time in them
  assert.deepEqual(files, ['one two', 'one two', 'one']); // the line up to it is one file, drawn twice
});

test('trimming a lit caption keeps each word at its moment, and undo puts the times back', () => {
  let cut = make([{ command: 'addItem', lane: 'caption', start: 2, length: 4, text: 'one two three four', highlight: { colour: '#FFD400', times: [0, 1, 2, 3.5] } }]);
  const item = items(cut, 'caption')[0];
  const shorter = edit(cut, { command: 'trim', id: item.id, length: 2 }).cut;
  assert.deepEqual(items(shorter, 'caption')[0].highlight.times, [0, 1, 2, 2]);
  assert.doesNotThrow(() => edit(shorter, { command: 'setHighlight', id: item.id, colour: '#00FF00' })); // the colour picker after a trim
  const off = edit(shorter, { command: 'setHighlight', id: item.id, off: true }).cut;
  assert.deepEqual(items(undo(off).cut, 'caption')[0].highlight.times, [0, 1, 2, 2]);
  assert.deepEqual(items(undo(shorter).cut, 'caption')[0], item);
  cut = edit(cut, { command: 'trim', id: item.id, start: 3, length: 3 }).cut; // the front trimmed by 1 s
  const moved = items(cut, 'caption')[0];
  assert.deepEqual(moved.highlight.times, [0, 0, 1, 2.5]);
  assert.equal(highlightAt(moved, 5.6), highlightAt(item, 5.6)); // "four" still lights at 5.5 s
  assert.ok(highlightWindows(moved).every((w) => w.to >= w.from));
});

test('a long filter graph is read from a file, so a minute of lit captions fits on any command line', async () => {
  const { scripted } = await import('../electron/cut-render.mjs');
  const { readFile, rm } = await import('node:fs/promises'); const { tmpdir } = await import('node:os'); const path = await import('node:path');
  const dir = await mkdtemp(path.join(tmpdir(), 'cut-graph-'));
  try {
    assert.deepEqual(scripted(['-i', 'a', '-filter_complex', 'short'], dir), ['-i', 'a', '-filter_complex', 'short']);
    const long = 'drawtext=x'.repeat(2000);
    const args = scripted(['-i', 'a', '-filter_complex', long, '-map', '[v]'], dir);
    assert.equal(args[2], '-filter_complex_script');
    assert.equal(await readFile(args[3], 'utf8'), long);
    assert.deepEqual([args[0], args[1], args[4], args[5]], ['-i', 'a', '-map', '[v]']);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('the overlay lane takes pictures with a place and fades; setPlace moves them, undo puts them back, and the graph lays them under the words', () => {
  const media = { '/f/logo.png': { still: true, video: true, audio: false, seconds: 0 }, '/f/clip.mp4': { still: false, video: true, audio: true, seconds: 5 } };
  const run = (cut, command) => edit(cut, command, { media }).cut;
  let cut = run(newCut(), { command: 'addItem', lane: 'overlay', start: 1, path: '/f/logo.png', fadeIn: 0.5 });
  const logo = items(cut, 'overlay')[0];
  assert.deepEqual([logo.id, logo.length, logo.place, logo.fadeIn], ['o1', 3, { x: 0.85, y: 0.15, width: 0.2, opacity: 1 }, 0.5]);
  assert.throws(() => run(cut, { command: 'addItem', lane: 'overlay', start: 0, path: '/f/clip.mp4' }), /not a picture/);
  assert.throws(() => run(cut, { command: 'addItem', lane: 'overlay', start: 0, path: '/f/logo.png', text: 'x' }), /has no text/);
  assert.throws(() => run(cut, { command: 'addItem', lane: 'title', start: 0, length: 1, text: 'x', place: { x: 0.5 } }), /Only pictures on the overlay lane/);
  assert.throws(() => run(cut, { command: 'move', id: 'o1', start: 0, lane: 'video' }), /stays on it/);
  assert.throws(() => run(cut, { command: 'setSound', id: 'o1', volume: 0.5 }), /no sound/);
  const moved = run(cut, { command: 'setPlace', id: 'o1', x: 0.1, opacity: 0.5, fadeOut: 1 });
  assert.deepEqual([items(moved, 'overlay')[0].place, items(moved, 'overlay')[0].fadeOut], [{ x: 0.1, y: 0.15, width: 0.2, opacity: 0.5 }, 1]);
  assert.deepEqual(items(undo(moved).cut, 'overlay')[0], logo);
  assert.throws(() => run(cut, { command: 'setPlace', id: 'o1', width: 0 }), /at least 0.02/);
  assert.deepEqual(cutSummary(moved).lanes.find((l) => l.lane === 'overlay').items[0].place, { x: 0.1, y: 0.15, width: 0.2, opacity: 0.5 });
  // A split keeps the fade in on the first part and the fade out on the second; undo joins them as they were.
  const parts = run(moved, { command: 'split', id: 'o1', at: 2.5 });
  assert.deepEqual(items(parts, 'overlay').map((i) => [i.fadeIn, i.fadeOut]), [[0.5, undefined], [undefined, 1]]);
  assert.deepEqual(items(undo(parts).cut, 'overlay')[0], items(moved, 'overlay')[0]);
  // Drawn after the video and before the titles.
  const withText = run(run(moved, { command: 'addItem', lane: 'video', start: 0, path: '/f/clip.mp4' }), { command: 'addItem', lane: 'title', start: 0, length: 2, text: 'Hi' });
  const io = { fontFile: () => 'font.ttf', textFile: () => 't.txt' };
  const graph = exportArgs(withText, 'out.mp4', io).args.join(' ');
  assert.match(graph, /-loop 1 -framerate 30 -t 3 -i \/f\/logo\.png/);
  assert.match(graph, /scale=384:-1,setsar=1,colorchannelmixer=aa=0\.5,fade=t=in:st=0:d=0\.5:alpha=1,fade=t=out:st=2:d=1:alpha=1,setpts=PTS-STARTPTS\+1\/TB/);
  assert.ok(graph.indexOf('[po') < graph.indexOf('drawtext') && graph.indexOf('[po') > graph.indexOf('[p0]'), 'above the video, below the words');
  const frame = frameArgs(withText, 1.25, 'f.png', io).join(' ');
  assert.match(frame, /colorchannelmixer=aa=0\.5,colorchannelmixer=aa=0\.5\[ov/); // see-through, and half way into its fade  // Trimmed shorter than its fades: the fades are clamped to the picture, never a negative start that stops the export.
  const short = run(run(moved, { command: 'setPlace', id: 'o1', fadeIn: 1, fadeOut: 1 }), { command: 'trim', id: 'o1', length: 0.5 });
  const shortGraph = exportArgs(short, 'out.mp4', io).args.join(' ');
  assert.doesNotMatch(shortGraph, /st=-/);
  assert.match(shortGraph, /fade=t=in:st=0:d=0\.5:alpha=1,fade=t=out:st=0:d=0\.5:alpha=1/);
});
