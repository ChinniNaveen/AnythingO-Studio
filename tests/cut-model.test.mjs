import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { COMMANDS, commandSchemas, cutSummary, edit, fitAt, fitFilter, fitRect, newCut, undo, redo } from '../src/cut-model.mjs';
import { createCutTools } from '../electron/cut-tools.mjs';
import { CUT_TOOLS, TOOLS } from '../integrations/agent-plugin/server/tools.mjs';

// A film folder with three 10 s clips (empty files: their lengths come from the stand-in info()).
async function setup() {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-cut-'));
  const film = path.join(base, 'My film');
  await mkdir(path.join(film, '06-video'), { recursive: true });
  const clips = [];
  for (const n of [1, 2, 3]) { const file = path.join(film, '06-video', `shot-${n}.mp4`); await writeFile(file, ''); clips.push(file); }
  const outside = path.join(base, 'elsewhere.mp4');
  await writeFile(outside, '');
  const tools = createCutTools({ filmRoot: () => film, extraRoots: async () => [], info: async () => ({ seconds: 10, audio: true, video: true }), ffmpeg: async () => {}, fontFile: () => 'font.ttf', readBoard: async () => ({ shots: [] }) });
  return { base, film, clips, outside, tools, done: () => rm(base, { recursive: true, force: true }) };
}

test('a 3-clip cut with dissolves, a title and 3 captions is built through cut_edit only, read back, and one undo removes the batch', async () => {
  const { film, clips, tools, done } = await setup();
  try {
    await tools.run('cut_new', { name: 'short', vertical: true });
    const edited = await tools.run('cut_edit', { cut: 'short', edit: { command: 'batch', commands: [
      { command: 'addSequence', clips: clips.map((p) => ({ path: p, length: 8 })), transition: { kind: 'dissolve', length: 1 } },
      { command: 'addItem', lane: 'title', start: 0, length: 3, text: 'The last light' },
      { command: 'addItem', lane: 'caption', start: 1, length: 4, text: 'It was the last lamp on the street.' },
      { command: 'addItem', lane: 'caption', start: 8, length: 5, text: 'Nobody had lit it for years.' },
      { command: 'addItem', lane: 'caption', start: 15, length: 6, text: 'Until tonight.' },
    ] } });
    // #245: the reply is short: what was added, not the whole cut (full: true gives the whole cut).
    assert.deepEqual([edited.ok, edited.total, edited.undo_steps, edited.added.length, edited.lanes, edited.changed, edited.removed], [true, 22, 1, 7, undefined, undefined, undefined]);
    assert.ok(JSON.stringify(edited).length < JSON.stringify(await tools.run('cut_read', { cut: 'short' })).length);
    const trimmed = await tools.run('cut_edit', { cut: 'short', edit: { command: 'trim', id: 't4', length: 2 } });
    assert.deepEqual(Object.keys(trimmed).sort(), ['changed', 'cut', 'file', 'ok', 'total', 'undo_steps']);
    assert.deepEqual(trimmed.changed.map((i) => [i.id, i.lane, i.length]), [['t4', 'title', 2]]);
    const styled = await tools.run('cut_edit', { cut: 'short', edit: { command: 'setStyle', id: 't4', style: { size: 0.1 } } });
    assert.deepEqual(styled.changed.map((i) => [i.id, i.style.size]), [['t4', 0.1]], 'a style change shows too');
    const whole = await tools.run('cut_edit', { cut: 'short', edit: { command: 'trim', id: 't4', length: 3 }, full: true });
    assert.deepEqual([whole.size, whole.lanes, whole.done.command, whole.ok], ['1080x1920', (await tools.run('cut_read', { cut: 'short' })).lanes, 'trim', undefined], 'full: true gives the whole cut');
    await tools.run('cut_undo', { cut: 'short' }); await tools.run('cut_undo', { cut: 'short' }); await tools.run('cut_undo', { cut: 'short' });
    const read = await tools.run('cut_read', { cut: 'short' });
    const video = read.lanes.find((l) => l.lane === 'video').items;
    assert.deepEqual(video.map((i) => [i.start, i.end, i.in]), [[0, 8, 0], [7, 15, 0], [14, 22, 0]], 'each clip overlaps the one before by the dissolve');
    assert.deepEqual(video.map((i) => i.transition_in || ''), ['', 'dissolve 1 s', 'dissolve 1 s']);
    assert.deepEqual(read.lanes.find((l) => l.lane === 'title').items.map((i) => [i.start, i.end, i.text]), [[0, 3, 'The last light']]);
    assert.deepEqual(read.lanes.find((l) => l.lane === 'caption').items.map((i) => [i.start, i.end]), [[1, 5], [8, 13], [15, 21]]);
    assert.equal(read.total, 22);
    assert.equal(read.undo_steps, 1, 'the whole batch is one step');
    const saved = JSON.parse(await readFile(path.join(film, '07-export', 'short.cut.json'), 'utf8'));
    assert.equal(saved.version, 1);
    const back = await tools.run('cut_undo', { cut: 'short' });
    assert.equal(back.total, 0);
    assert.ok(back.lanes.every((l) => !l.items.length), 'one undo took the whole batch back');
    const again = await tools.run('cut_redo', { cut: 'short' });
    assert.equal(again.total, 22, 'redo brings it back without reading the clips again');
    assert.deepEqual(again.lanes.find((l) => l.lane === 'video').items.map((i) => i.id), video.map((i) => i.id), 'redo makes the same ids');
  } finally { await done(); }
});

test('bad arguments are refused with a plain message and the cut file is unchanged', async () => {
  const { film, clips, outside, tools, done } = await setup();
  try {
    await tools.run('cut_new', { name: 'short' });
    await tools.run('cut_edit', { cut: 'short', edit: { command: 'addItem', lane: 'video', start: 0, path: clips[0], length: 5 } });
    const file = path.join(film, '07-export', 'short.cut.json');
    const before = await readFile(file, 'utf8');
    const refused = async (editCommand, pattern) => {
      await assert.rejects(tools.run('cut_edit', { cut: 'short', edit: editCommand }), pattern);
      assert.equal(await readFile(file, 'utf8'), before, 'the file is unchanged');
    };
    await refused({ command: 'addItem', lane: 'video', start: 5, path: clips[1], in: 4, length: 8 }, /only 10 s long.*at most 6 s/);
    await refused({ command: 'trim', id: 'v1', length: 12 }, /only 10 s long/);
    await refused({ command: 'trim', id: 'nope', length: 2 }, /There is no item "nope"/);
    await refused({ command: 'addItem', lane: 'video', start: 0, path: outside }, /outside the folders Studio lets an agent use.*call add_media/);
    await refused({ command: 'addItem', lane: 'video', start: -1, path: clips[1] }, /start time must be at least 0/);
    await refused({ command: 'setTransition', id: 'v1', kind: 'dissolve', length: 1 }, /dissolves from the clip before it/);
    await refused({ command: 'batch', commands: [{ command: 'addItem', lane: 'title', start: 0, length: 2, text: 'ok' }, { command: 'remove', id: 'ghost' }] }, /Command 2 \(remove\): There is no item "ghost"/);
    await refused({ command: 'shuffle' }, /There is no command "shuffle"/);
    await refused({ command: 'addItem', lane: 'title', start: 0, length: 2, text: 'hi', style: { size: 9 } }, /style.size must be at most 0.3/);
    await assert.rejects(tools.run('cut_read', { cut: path.join(path.dirname(outside), 'x.cut.json') }), /outside the folders/);
    // A cut changed by hand to point outside is refused before ffmpeg reads anything.
    const changed = JSON.parse(before); changed.lanes[0].items[0].path = outside;
    await writeFile(file, JSON.stringify(changed));
    await assert.rejects(tools.run('cut_frame', { cut: 'short', time: 1 }), /outside the folders/);
    await assert.rejects(tools.run('cut_export', { cut: 'short' }), /outside the folders/);
  } finally { await done(); }
});

test('the schemas the MCP server lists for cut_edit come from the definition table', () => {
  const listed = TOOLS.find((t) => t.name === 'cut_edit');
  assert.ok(listed, 'cut_edit is offered');
  const schemas = listed.inputSchema.properties.edit.oneOf;
  assert.deepEqual(schemas, commandSchemas());
  assert.deepEqual(schemas.map((s) => s.title), Object.keys(COMMANDS));
  for (const schema of schemas) {
    const def = COMMANDS[schema.title];
    assert.deepEqual(Object.keys(schema.properties), ['command', ...Object.keys(def.properties)], schema.title);
    assert.deepEqual(schema.required, ['command', ...def.required], schema.title);
  }
  assert.deepEqual(CUT_TOOLS.map((t) => t.name), ['cut_list', 'cut_new', 'cut_read', 'cut_edit', 'cut_undo', 'cut_redo', 'cut_frame', 'cut_export', 'cut_export_stop', 'cut_export_status', 'cut_add_animation', 'cut_from_film', 'cut_thumbnail', 'cut_audit', 'cut_search_footage', 'cut_hybrid_retime']);
});

test('split, move, setText, setStyle and remove each undo exactly', () => {
  const media = { '/f/a.mp4': { seconds: 10, audio: true, video: true } };
  let cut = newCut();
  cut = edit(cut, { command: 'addItem', lane: 'video', start: 0, path: '/f/a.mp4', in: 1, length: 6 }, { media }).cut;
  cut = edit(cut, { command: 'addItem', lane: 'caption', start: 0, length: 3, text: 'Hello' }).cut;
  const states = [JSON.stringify(cut.lanes)];
  for (const command of [
    { command: 'split', id: 'v1', at: 2 },
    { command: 'move', id: 'c2', start: 4 },
    { command: 'setText', id: 'c2', text: 'Hi there' },
    { command: 'setStyle', id: 'c2', style: { y: 0.1, colour: '#ffcc00' } },
    { command: 'remove', id: 'v1' },
  ]) { cut = edit(cut, command).cut; states.push(JSON.stringify(cut.lanes)); }
  const parts = JSON.parse(states[1])[0].items;
  assert.deepEqual(parts.map((i) => [i.id, i.start, i.length, i.in]), [['v1', 0, 2, 1], ['v3', 2, 4, 3]], 'the second part starts further into the clip');
  for (let i = states.length - 2; i >= 0; i -= 1) { cut = undo(cut).cut; assert.equal(JSON.stringify(cut.lanes), states[i]); }
  assert.equal(cut.history.undo.length, 2, 'the two adds are still there to undo');
  assert.throws(() => undo(undo(undo(cut).cut).cut), /nothing to undo/);
  cut = redo(redo(cut).cut).cut;
  assert.equal(JSON.stringify(cut.lanes), states[2]);
});

test('pictures last as long as asked, and clips refuse lanes they do not fit', () => {
  const media = { '/f/still.png': { seconds: 0, audio: false, video: true, still: true }, '/f/song.mp3': { seconds: 30, audio: true, video: false } };
  let cut = newCut();
  cut = edit(cut, { command: 'addItem', lane: 'video', start: 0, path: '/f/still.png', length: 40 }, { media }).cut;
  assert.equal(cut.lanes[0].items[0].length, 40);
  assert.throws(() => edit(cut, { command: 'addItem', lane: 'video', start: 0, path: '/f/song.mp3' }, { media }), /no picture/);
  assert.throws(() => edit(cut, { command: 'addItem', lane: 'sound', start: 0, path: '/f/still.png' }, { media }), /no sound/);
  assert.throws(() => edit(cut, { command: 'addItem', lane: 'title', start: 0, path: '/f/still.png' }, { media }), /takes text/);
  cut = edit(cut, { command: 'addItem', lane: 'sound', start: 2, path: '/f/song.mp3' }, { media }).cut;
  assert.equal(cut.lanes.find((l) => l.id === 'sound').items[0].length, 30);
});

// #151: a wide cut made for a tall film can be turned tall, as one undo step.
test('setSize changes the frame size and undo brings the old size back', () => {
  let cut = newCut();
  cut = edit(cut, { command: 'setSize', width: 1080, height: 1920 }).cut;
  assert.deepEqual(cut.size, { w: 1080, h: 1920 });
  cut = undo(cut).cut;
  assert.deepEqual(cut.size, { w: 1920, h: 1080 });
  assert.throws(() => edit(cut, { command: 'setSize', width: 1081, height: 1920 }), /even numbers/);
  assert.ok(commandSchemas().some((s) => s.title === 'setSize'), 'agents see setSize too');
});

// #242: how a clip or picture sits in the frame: bars (as before), fill, or custom with a Ken Burns move.
test('each clip has a fit: bars by default, fill, or custom with an eased move; Fill all sets every clip, and undo puts each back', () => {
  const media = { '/f/a.mp4': { seconds: 10, audio: true, video: true }, '/f/b.png': { still: true, video: true } };
  let cut = newCut({ width: 1080, height: 1920 });
  cut = edit(cut, { command: 'addSequence', clips: [{ path: '/f/a.mp4', length: 4 }, { path: '/f/b.png', length: 3, fit: { mode: 'custom', x: 0.3, zoom: 1.5 } }] }, { media }).cut;
  const [a, b] = cut.lanes[0].items;
  assert.equal(a.fit, undefined, 'bars is the default and is not stored, so old cuts read the same');
  assert.deepEqual(b.fit, { mode: 'custom', x: 0.3, y: 0.5, zoom: 1.5 });
  assert.ok(JSON.stringify(cutSummary(cut)).includes('"zoom":1.5'), 'cut_read shows the fit, so an agent can check it');
  const filled = edit(cut, { command: 'setFit', all: true, mode: 'fill' }).cut;
  assert.deepEqual(filled.lanes[0].items.map((i) => i.fit), [{ mode: 'fill' }, { mode: 'fill' }]);
  const back = undo(filled).cut;
  assert.deepEqual(back.lanes[0].items.map((i) => i.fit), [undefined, { mode: 'custom', x: 0.3, y: 0.5, zoom: 1.5 }], 'one undo puts every clip back as it was');
  const moving = edit(cut, { command: 'setFit', id: a.id, mode: 'custom', zoom: 1, end: { zoom: 2, x: 0.2 } }).cut.lanes[0].items[0];
  assert.deepEqual(moving.fit, { mode: 'custom', x: 0.5, y: 0.5, zoom: 1, end: { x: 0.2, y: 0.5, zoom: 2 } });
  assert.deepEqual(fitAt(moving.fit, 0), { mode: 'custom', x: 0.5, y: 0.5, zoom: 1 });
  assert.deepEqual(fitAt(moving.fit, 1), { mode: 'custom', x: 0.2, y: 0.5, zoom: 2 });
  assert.ok(Math.abs(fitAt(moving.fit, 0.5).zoom - 1.5) < 1e-9, 'half way it is half way');
  assert.ok(fitAt(moving.fit, 0.1).zoom - 1 < 0.1 * 1, 'it eases in: slower than straight at the start');
  // A split carries the move on: the first part ends where the move is at the split.
  const split = edit(edit(cut, { command: 'setFit', id: a.id, mode: 'custom', zoom: 1, end: { zoom: 2 } }).cut, { command: 'split', id: a.id, at: 2 }).cut;
  const [first, second] = split.lanes[0].items.filter((i) => i.path === '/f/a.mp4');
  assert.deepEqual([first.fit.end.zoom, second.fit.zoom, second.fit.end.zoom], [1.5, 1.5, 2]);
  assert.deepEqual(undo(split).cut.lanes[0].items[0].fit, { mode: 'custom', x: 0.5, y: 0.5, zoom: 1, end: { x: 0.5, y: 0.5, zoom: 2 } });
  // Plain messages for what can't be.
  for (const [command, words] of [
    [{ command: 'setFit', id: a.id, mode: 'stretch' }, /bars", "fill" or "custom/],
    [{ command: 'setFit', id: a.id, mode: 'fill', zoom: 2 }, /Use mode custom/],
    [{ command: 'setFit', id: a.id, mode: 'custom', zoom: 0.5 }, /zoom must be at least 1/],
    [{ command: 'setFit', id: a.id, all: true, mode: 'fill' }, /id or all, not both/],
    [{ command: 'setFit', mode: 'fill' }, /There is no item/],
  ]) assert.throws(() => edit(cut, command), words);
  const text = edit(cut, { command: 'addItem', lane: 'title', start: 0, length: 1, text: 'Hi' }).cut;
  assert.throws(() => edit(text, { command: 'setFit', id: text.lanes[1].items[0].id, mode: 'fill' }), /Only video clips and pictures/);
});

test('the layout: bars shows all of it, fill covers the frame, custom moves only as far as keeps it covered', () => {
  const frame = { w: 1080, h: 1920 }; const wide = { w: 1280, h: 720 };
  assert.deepEqual(fitRect(undefined, wide, frame), { x: 0, y: 656, w: 1080, h: 608 });
  assert.deepEqual(fitRect({ mode: 'fill' }, wide, frame), { x: -1167, y: 0, w: 3414, h: 1920 });
  assert.deepEqual(fitRect({ mode: 'custom', x: 0, y: 0.5, zoom: 1 }, wide, frame), { x: 0, y: 0, w: 3414, h: 1920 }, 'x 0 stops at the left edge: no bar');
  assert.deepEqual(fitRect({ mode: 'custom', x: 0.25, y: 0.5, zoom: 1.5 }, wide, frame), { x: -740, y: -480, w: 5120, h: 2880 });
  assert.match(fitFilter(undefined, frame), /force_original_aspect_ratio=decrease,pad=1080:1920/);
  assert.doesNotMatch(fitFilter({ mode: 'fill' }, frame), /eval=frame/, 'a still layout is worked out once');
  assert.match(fitFilter({ mode: 'custom', x: 0.5, y: 0.5, zoom: 1, end: { x: 0.5, y: 0.5, zoom: 2 } }, frame, { length: 3 }), /eval=frame.*clip\(t\/3,0,1\)/);
  assert.match(fitFilter({ mode: 'custom', x: 0.5, y: 0.5, zoom: 1, end: { x: 0.5, y: 0.5, zoom: 2 } }, frame, { length: 3, at: 1.5 }), /\*1\.5\//, 'one frame has the values filled in');
});

test('setSpeed validates bounds, rejects speedRamp/text, clamps fades, and undoes/redoes atomically', () => {
  const media = {
    '/f/vid.mp4': { seconds: 8, audio: true, video: true },
    '/f/voice.wav': { seconds: 6, audio: true, video: false },
    '/f/still.png': { seconds: 0, audio: false, video: true, still: true },
  };
  let cut = newCut();
  cut = edit(cut, { command: 'addItem', lane: 'video', start: 0, path: '/f/vid.mp4', length: 4 }, { media }).cut;
  cut = edit(cut, { command: 'addItem', lane: 'dialogue', start: 0, path: '/f/voice.wav', length: 6, fadeIn: 5.2, fadeOut: 5.4, follows: 'v1' }, { media }).cut;
  cut = edit(cut, { command: 'addItem', lane: 'caption', start: 0, length: 3, text: 'Hello' }).cut;
  cut = edit(cut, { command: 'addItem', lane: 'video', start: 5, path: '/f/still.png', length: 3 }, { media }).cut;

  // Shrink voice clip via setSpeed (clamps fades to 4.8s), then undo restores speed=1, length=6, fadeIn=5.2, fadeOut=5.4
  const sped = edit(cut, { command: 'setSpeed', id: 's2', speed: 1.25, length: 4.8 }).cut;
  const s2After = sped.lanes.find((l) => l.id === 'dialogue').items[0];
  assert.equal(s2After.speed, 1.25);
  assert.equal(s2After.length, 4.8);
  assert.equal(s2After.fadeIn, 4.8);
  assert.equal(s2After.fadeOut, 4.8);

  const undone = undo(sped).cut;
  const s2Back = undone.lanes.find((l) => l.id === 'dialogue').items[0];
  assert.equal(s2Back.speed, 1);
  assert.equal(s2Back.length, 6);
  assert.equal(s2Back.fadeIn, 5.2);
  assert.equal(s2Back.fadeOut, 5.4);

  const redone = redo(undone).cut;
  assert.equal(redone.lanes.find((l) => l.id === 'dialogue').items[0].speed, 1.25);

  // fitSource preserves source span on video & still picture
  const fitVid = edit(cut, { command: 'setSpeed', id: 'v1', speed: 2, fitSource: true }).cut;
  assert.equal(fitVid.lanes[0].items[0].length, 2);
  const fitStill = edit(cut, { command: 'setSpeed', id: 'v4', speed: 0.5, length: 6 }).cut;
  assert.equal(fitStill.lanes[0].items[1].length, 6);

  // Validation guards
  assert.throws(() => edit(cut, { command: 'setSpeed', id: 'c3', speed: 1.5 }), /not a video clip or sound item/i);
  assert.throws(() => edit(cut, { command: 'setSpeed', id: 'v1', speed: 0.1 }), /at least 0\.25/i);
  assert.throws(() => edit(cut, { command: 'setSpeed', id: 'v1', speed: 5 }), /at most 4/i);
  assert.throws(() => edit(cut, { command: 'setSpeed', id: 'v1', speed: 3, length: 4 }), /only 8 s long/i);

  const ramped = edit(cut, { command: 'setSpeedRamp', id: 'v1', preset: 'ramp-in' }).cut;
  assert.throws(() => edit(ramped, { command: 'setSpeed', id: 'v1', speed: 1.2 }), /Clear the speed ramp/i);
  const locked = edit(cut, { command: 'setLane', lane: 'dialogue', locked: true }).cut;
  assert.throws(() => edit(locked, { command: 'setSpeed', id: 's2', speed: 1.25, length: 4.8 }), /locked/i);
});
